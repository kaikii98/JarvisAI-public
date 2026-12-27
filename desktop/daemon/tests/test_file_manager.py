"""Tests for Module 1: FileManagerService & /v1/files/* safety and lifecycle."""
from __future__ import annotations

import base64
import inspect
import os
from pathlib import Path
from typing import Dict

import pytest
from fastapi.testclient import TestClient

from app.config import ConfigStore
from app.errors import ApiError, BadRequest, Forbidden
from app.services import file_manager as fm_module
from app.services.fast_search_index import detect_source_tag
from app.services.file_manager import MAX_PREVIEW_BYTES, FileManagerService


def test_file_manager_never_uses_permanent_delete() -> None:
    src = inspect.getsource(fm_module)
    assert "os.remove" not in src
    assert "os.unlink" not in src
    assert "shutil.rmtree" not in src


def test_source_tag_detection() -> None:
    assert detect_source_tag("/Users/demo/xwechat_files/doc/a.md") == "微信"
    assert detect_source_tag("C:\\Users\\demo\\WXWork\\file\\b.docx") == "企微"
    assert detect_source_tag("/Users/demo/Desktop/note.txt") == "桌面"
    assert detect_source_tag("/Users/demo/Downloads/pkg.csv") == "下载"
    assert detect_source_tag("/Users/demo/Documents/plan.md") == "文档"


def test_protected_paths_and_traversal_blocked(store: ConfigStore, tmp_path: Path) -> None:
    fake_home = tmp_path / "fake_home"
    ssh_dir = fake_home / ".ssh"
    ssh_dir.mkdir(parents=True)
    secret_key = ssh_dir / "id_ed25519"
    secret_key.write_text("dummy", encoding="utf-8")

    svc = FileManagerService(store, home_dir=fake_home)

    with pytest.raises(Forbidden):
        svc.preview(str(secret_key))

    with pytest.raises(Forbidden):
        svc.rename(str(secret_key), "renamed_key")

    with pytest.raises(Forbidden):
        svc.trash([str(secret_key)], confirmed=True)

    with pytest.raises(Forbidden):
        svc.validate_path(str(tmp_path / "a" / ".." / "b.txt"), must_exist=False)

    for sys_path in ("/System/Library/CoreServices", "C:\\Windows\\System32\\cmd.exe"):
        with pytest.raises(Forbidden):
            svc.rename(sys_path, "evil")

    with pytest.raises(Forbidden):
        svc.trash(["D:\\JarvisAI\\archive.txt"], confirmed=True)


def test_symlink_escape_to_secret_blocked(store: ConfigStore, tmp_path: Path) -> None:
    fake_home = tmp_path / "fake_home"
    aws_dir = fake_home / ".aws"
    aws_dir.mkdir(parents=True)
    creds = aws_dir / "credentials"
    creds.write_text("secret", encoding="utf-8")

    work = tmp_path / "work"
    work.mkdir()
    link = work / "alias.txt"
    os.symlink(creds, link)

    svc = FileManagerService(store, home_dir=fake_home)
    with pytest.raises(Forbidden):
        svc.preview(str(link))


def test_preview_200kb_truncation_and_image_meta(client: TestClient, auth: Dict[str, str], tmp_path: Path) -> None:
    big_file = tmp_path / "large.log"
    big_file.write_bytes(b"A" * (MAX_PREVIEW_BYTES + 1024))

    res = client.post("/v1/files/preview", headers=auth, json={"path": str(big_file)})
    assert res.status_code == 200
    body = res.json()
    assert body["truncated"] is True
    assert len(body["content"].encode("utf-8")) == MAX_PREVIEW_BYTES

    # 1x1 PNG
    png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    img_file = tmp_path / "pixel.png"
    img_file.write_bytes(base64.b64decode(png_b64))

    res_img = client.post("/v1/files/preview", headers=auth, json={"path": str(img_file)})
    assert res_img.status_code == 200
    img_body = res_img.json()
    assert img_body["kind"] == "image"
    assert img_body["width"] == 1
    assert img_body["height"] == 1


def test_reveal_and_rename_validation(client: TestClient, auth: Dict[str, str], tmp_path: Path) -> None:
    f1 = tmp_path / "alpha.md"
    f2 = tmp_path / "beta.md"
    f1.write_text("# alpha", encoding="utf-8")
    f2.write_text("# beta", encoding="utf-8")

    revealed = []
    client.app.state.desktop.file_manager._reveal_runner = lambda cmd: revealed.append(cmd)
    r_rev = client.post("/v1/files/reveal", headers=auth, json={"path": str(f1)})
    assert r_rev.status_code == 200
    assert len(revealed) == 1

    # Illegal characters
    bad = client.post("/v1/files/rename", headers=auth, json={"path": str(f1), "new_name": "../bad.md"})
    assert bad.status_code == 400

    # Conflict overwrite blocked
    dup = client.post("/v1/files/rename", headers=auth, json={"path": str(f1), "new_name": "beta.md"})
    assert dup.status_code == 409

    # Valid rename
    ok = client.post("/v1/files/rename", headers=auth, json={"path": str(f1), "new_name": "gamma.md"})
    assert ok.status_code == 200
    assert (tmp_path / "gamma.md").is_file()
    assert not f1.exists()


def test_batch_move_plan_apply_undo_reverse_order(
    client: TestClient, auth: Dict[str, str], tmp_path: Path
) -> None:
    src_dir = tmp_path / "src"
    dst_dir = tmp_path / "dst"
    src_dir.mkdir()
    dst_dir.mkdir()

    a = src_dir / "one.txt"
    b = src_dir / "two.txt"
    conflict_src = src_dir / "dup.txt"
    conflict_dst = dst_dir / "dup.txt"
    a.write_text("1", encoding="utf-8")
    b.write_text("2", encoding="utf-8")
    conflict_src.write_text("src", encoding="utf-8")
    conflict_dst.write_text("existing", encoding="utf-8")

    plan_res = client.post(
        "/v1/files/batch-move/plan",
        headers=auth,
        json={"paths": [str(a), str(b), str(conflict_src)], "target_dir": str(dst_dir)},
    )
    assert plan_res.status_code == 200
    plan = plan_res.json()
    assert plan["movable_count"] == 2
    assert plan["conflict_count"] == 1
    plan_id = plan["plan_id"]

    apply_res = client.post(
        "/v1/files/batch-move/apply",
        headers=auth,
        json={"plan_id": plan_id, "confirmed": True},
    )
    assert apply_res.status_code == 200
    applied = apply_res.json()
    assert applied["moved_count"] == 2
    assert (dst_dir / "one.txt").is_file()
    assert (dst_dir / "two.txt").is_file()
    assert conflict_src.is_file()  # conflict skipped

    undo_token = applied["undo_token"]
    undo_res = client.post(
        "/v1/files/batch-move/undo",
        headers=auth,
        json={"undo_token": undo_token},
    )
    assert undo_res.status_code == 200
    undone = undo_res.json()
    assert undone["restored_count"] == 2
    assert [it["src"] for it in undone["items"]] == [str(b), str(a)]
    assert a.is_file() and b.is_file()


def test_trash_requires_confirmed_and_uses_trash_backend(
    client: TestClient, auth: Dict[str, str], tmp_path: Path
) -> None:
    target = tmp_path / "trash_me.txt"
    target.write_text("bye", encoding="utf-8")

    unconfirmed = client.post("/v1/files/trash", headers=auth, json={"paths": [str(target)]})
    assert unconfirmed.status_code == 400
    assert target.is_file()

    trashed_bin = tmp_path / "mock_trash"
    trashed_bin.mkdir()

    def _mock_trash(p: Path) -> str:
        p.rename(trashed_bin / p.name)
        return "mock_trash"

    client.app.state.desktop.file_manager._trash_backend = _mock_trash
    ok = client.post(
        "/v1/files/trash",
        headers=auth,
        json={"paths": [str(target)], "confirmed": True},
    )
    assert ok.status_code == 200
    assert ok.json()["trashed_count"] == 1
    assert not target.exists()
    assert (trashed_bin / "trash_me.txt").is_file()


def test_post_files_search_endpoint(client: TestClient, auth: Dict[str, str]) -> None:
    res = client.post("/v1/files/search", headers=auth, json={"q": "", "kind": "all", "limit": 5})
    assert res.status_code == 200
    data = res.json()
    assert "hits" in data
