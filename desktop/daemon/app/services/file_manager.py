"""Safe desktop file management service: preview, reveal, rename, batch-move/undo, and system trash."""
from __future__ import annotations

import ctypes
import json
import os
import platform
import re
import shutil
import struct
import subprocess
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from ..audit import AuditLog
from ..config import ConfigStore
from ..errors import ApiError, BadRequest, Forbidden
from .fast_search_index import detect_source_tag
from .media_files import MediaFilesService, guess_mime_type

MAX_PREVIEW_BYTES = 200 * 1024  # 200 KB
UNDO_LOG_FILENAME = "file_undo_log.json"

TEXT_PREVIEW_EXTENSIONS = frozenset(
    {
        ".txt",
        ".md",
        ".markdown",
        ".json",
        ".jsonl",
        ".csv",
        ".tsv",
        ".py",
        ".ts",
        ".tsx",
        ".js",
        ".jsx",
        ".mjs",
        ".cjs",
        ".css",
        ".scss",
        ".html",
        ".htm",
        ".xml",
        ".yaml",
        ".yml",
        ".toml",
        ".ini",
        ".cfg",
        ".conf",
        ".env.example",
        ".sh",
        ".bash",
        ".zsh",
        ".sql",
        ".rs",
        ".go",
        ".java",
        ".kt",
        ".swift",
        ".c",
        ".h",
        ".cpp",
        ".hpp",
        ".rb",
        ".php",
        ".log",
        ".diff",
        ".patch",
    }
)

IMAGE_EXTENSIONS = frozenset(
    {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico", ".heic", ".tiff"}
)

_WINDOWS_INVALID_NAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_WINDOWS_RESERVED_NAMES = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
)


def _normalize_slash(raw: str) -> str:
    return raw.replace("\\", "/").rstrip("/") or "/"


def _is_within_norm(parent_norm: str, target_norm: str) -> bool:
    p = parent_norm.lower()
    t = target_norm.lower()
    if p == "/":
        return t.startswith("/")
    return t == p or t.startswith(p + "/")


def _has_traversal_segment(raw_path: str) -> bool:
    norm = raw_path.replace("\\", "/")
    parts = [seg for seg in norm.split("/") if seg]
    return ".." in parts


def _read_image_dimensions(path: Path) -> Tuple[Optional[int], Optional[int]]:
    """Best-effort pure-stdlib image dimension reader for PNG/JPEG/GIF/WEBP."""
    try:
        with open(path, "rb") as handle:
            head = handle.read(32)
            if len(head) >= 24 and head[:8] == b"\x89PNG\r\n\x1a\n":
                w, h = struct.unpack(">II", head[16:24])
                return int(w), int(h)
            if len(head) >= 10 and head[:6] in (b"GIF87a", b"GIF89a"):
                w, h = struct.unpack("<HH", head[6:10])
                return int(w), int(h)
            if len(head) >= 30 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                chunk = head[12:16]
                if chunk == b"VP8X":
                    w = 1 + int.from_bytes(head[24:27], "little")
                    h = 1 + int.from_bytes(head[27:30], "little")
                    return w, h
            if head[:2] == b"\xff\xd8":
                handle.seek(2)
                while True:
                    marker_hdr = handle.read(2)
                    if len(marker_hdr) < 2 or marker_hdr[0] != 0xFF:
                        break
                    marker = marker_hdr[1]
                    if marker in (0xD8, 0xD9, 0x00):
                        continue
                    size_bytes = handle.read(2)
                    if len(size_bytes) < 2:
                        break
                    seg_len = struct.unpack(">H", size_bytes)[0]
                    if marker in (0xC0, 0xC1, 0xC2, 0xC3):
                        data = handle.read(5)
                        if len(data) == 5:
                            h, w = struct.unpack(">HH", data[1:5])
                            return int(w), int(h)
                        break
                    if seg_len < 2:
                        break
                    handle.seek(seg_len - 2, os.SEEK_CUR)
    except OSError:
        return None, None
    return None, None


class FileManagerService:
    """Safe file operations layered over the fast file search index."""

    def __init__(
        self,
        store: ConfigStore,
        *,
        media_files: Optional[MediaFilesService] = None,
        audit: Optional[AuditLog] = None,
        home_dir: Optional[Path] = None,
        reveal_runner: Optional[Callable[[List[str]], None]] = None,
        trash_backend: Optional[Callable[[Path], str]] = None,
    ) -> None:
        self.store = store
        self.media_files = media_files
        self.audit = audit
        self._home_dir = home_dir
        self._reveal_runner = reveal_runner
        self._trash_backend = trash_backend
        self._lock = threading.Lock()
        self._plans: Dict[str, Dict[str, Any]] = {}
        self._undo_path = self.store.home / UNDO_LOG_FILENAME

    # ------------------------------------------------------------------ safety
    def _secret_roots(self) -> List[str]:
        home = (self._home_dir or Path.home()).resolve()
        return [
            _normalize_slash(os.path.realpath(home / ".ssh")),
            _normalize_slash(os.path.realpath(home / ".aws")),
            _normalize_slash(os.path.realpath(home / ".gnupg")),
            _normalize_slash(os.path.realpath(home / ".kube")),
            _normalize_slash(os.path.realpath(home / ".jarvis-desktop")),
        ]

    def _system_roots(self) -> List[str]:
        roots = [
            "/System",
            "/usr",
            "/bin",
            "/sbin",
            "/etc",
            "/private/etc",
            "/Library/System",
            "C:/Windows",
            "C:/Program Files",
            "C:/Program Files (x86)",
        ]
        out: List[str] = []
        for item in roots:
            out.append(_normalize_slash(item))
            if item.startswith("/"):
                try:
                    out.append(_normalize_slash(os.path.realpath(item)))
                except OSError:
                    pass
        return out

    def _archive_roots(self) -> List[str]:
        return ["d:/jarvisai", "/d/jarvisai"]

    def _check_protected(self, raw_path: str, real_path: Path, *, allow_system_read: bool = False) -> None:
        raw_norm = _normalize_slash(str(raw_path or ""))
        real_norm = _normalize_slash(str(real_path))

        for candidate in (raw_norm, real_norm):
            for sec_root in self._secret_roots():
                if _is_within_norm(sec_root, candidate):
                    raise Forbidden("protected_secret_path", "安全拦截：禁止访问密钥或凭据目录")
            for arc_root in self._archive_roots():
                if _is_within_norm(arc_root, candidate):
                    raise Forbidden("protected_archive_path", "安全拦截：禁止修改或操作只读归档目录 D:\\JarvisAI")
            if not allow_system_read:
                for sys_root in self._system_roots():
                    if _is_within_norm(sys_root, candidate):
                        raise Forbidden("protected_system_path", "安全拦截：禁止修改或删除系统目录")

    def validate_path(
        self,
        raw_path: str,
        *,
        must_exist: bool = True,
        allow_dir: bool = False,
        allow_system_read: bool = False,
    ) -> Path:
        raw = str(raw_path or "").strip()
        if not raw or "\x00" in raw:
            raise BadRequest("invalid_path", "文件路径不能为空或包含非法空字节")
        if _has_traversal_segment(raw):
            raise Forbidden("path_traversal_blocked", "安全拦截：路径中不允许包含 .. 穿越段")

        real = Path(os.path.realpath(raw))
        self._check_protected(raw, real, allow_system_read=allow_system_read)

        if must_exist:
            if not real.exists():
                raise ApiError(404, "file_not_found", f"目标路径不存在：{real}")
            if not allow_dir and real.is_dir():
                raise BadRequest("expected_file", "目标路径是目录而非文件")
        return real

    def _validate_filename(self, new_name: str) -> str:
        clean = str(new_name or "").strip()
        if not clean or clean in (".", ".."):
            raise BadRequest("invalid_filename", "文件名不能为空或为 . / ..")
        if "/" in clean or "\\" in clean or ".." in clean:
            raise BadRequest("invalid_filename", "文件名不允许包含路径分隔符或 ..")
        if _WINDOWS_INVALID_NAME_RE.search(clean):
            raise BadRequest("invalid_filename", "文件名包含非法字符")
        stem = Path(clean).stem.upper()
        if stem in _WINDOWS_RESERVED_NAMES:
            raise BadRequest("invalid_filename", "文件名使用了系统保留名称")
        return clean

    # ------------------------------------------------------------------ L0 preview
    def preview(self, raw_path: str) -> Dict[str, Any]:
        real = self.validate_path(raw_path, must_exist=True, allow_dir=False, allow_system_read=True)
        try:
            stat = real.stat()
        except PermissionError as exc:
            raise Forbidden("file_permission_denied", "当前文件无读取权限") from exc

        ext = real.suffix.lower()
        mime_type = guess_mime_type(real)
        source = detect_source_tag(str(real))
        mtime_str = datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M")

        base_meta: Dict[str, Any] = {
            "name": real.name,
            "path": str(real),
            "size_bytes": int(stat.st_size),
            "mtime": int(stat.st_mtime),
            "mtime_str": mtime_str,
            "mime_type": mime_type,
            "extension": ext,
            "source": source,
            "preview_limit_bytes": MAX_PREVIEW_BYTES,
        }

        if ext in IMAGE_EXTENSIONS or mime_type.startswith("image/"):
            width, height = _read_image_dimensions(real)
            thumb_url = None
            if self.media_files is not None:
                try:
                    tok = self.media_files.issue_stream_token(path=str(real))
                    thumb_url = tok.get("preview_url") or tok.get("stream_url")
                except Exception:
                    thumb_url = None
            return {
                **base_meta,
                "kind": "image",
                "width": width,
                "height": height,
                "thumbnail_url": thumb_url,
                "content": "",
                "truncated": False,
            }

        if ext in TEXT_PREVIEW_EXTENSIONS or mime_type.startswith("text/") or ext == "":
            try:
                with open(real, "rb") as handle:
                    raw_bytes = handle.read(MAX_PREVIEW_BYTES + 1)
            except PermissionError as exc:
                raise Forbidden("file_permission_denied", "当前文件无读取权限") from exc

            if b"\x00" in raw_bytes[:4096]:
                return {
                    **base_meta,
                    "kind": "binary",
                    "content": "二进制文件不支持纯文本预览，可使用本地打开或交给 Codex 分析。",
                    "truncated": False,
                }

            truncated = len(raw_bytes) > MAX_PREVIEW_BYTES
            text = raw_bytes[:MAX_PREVIEW_BYTES].decode("utf-8", errors="replace")
            kind = "markdown" if ext in (".md", ".markdown") else "csv" if ext in (".csv", ".tsv") else "json" if ext == ".json" else "text"
            return {
                **base_meta,
                "kind": kind,
                "content": text,
                "truncated": truncated,
            }

        return {
            **base_meta,
            "kind": "binary",
            "content": f"暂不支持直接全文预览 {ext or '该类型'} 文件，请使用打开目录或本地应用查看。",
            "truncated": False,
        }

    # ------------------------------------------------------------------ L0 reveal
    def reveal(self, raw_path: str) -> Dict[str, Any]:
        real = self.validate_path(raw_path, must_exist=True, allow_dir=True, allow_system_read=True)
        sys_name = platform.system()
        if sys_name == "Darwin":
            cmd = ["open", "-R", str(real)]
        elif sys_name == "Windows":
            cmd = ["explorer", f"/select,{real}"]
        else:
            target = real if real.is_dir() else real.parent
            cmd = ["xdg-open", str(target)]

        if self._reveal_runner is not None:
            self._reveal_runner(cmd)
        else:
            try:
                subprocess.run(cmd, shell=False, check=False, timeout=5)
            except Exception as exc:
                raise ApiError(500, "reveal_failed", f"无法打开文件所在目录：{exc}") from exc

        return {"ok": True, "path": str(real), "message": "已在系统文件管理器中定位"}

    # ------------------------------------------------------------------ L1 rename
    def rename(self, raw_path: str, new_name: str) -> Dict[str, Any]:
        real = self.validate_path(raw_path, must_exist=True, allow_dir=False, allow_system_read=False)
        clean_name = self._validate_filename(new_name)
        target = real.parent / clean_name

        if target.resolve() == real.resolve():
            return {"ok": True, "old_path": str(real), "new_path": str(real), "name": real.name}

        if target.exists() or target.is_symlink():
            raise ApiError(409, "name_conflict", f"同目录下已存在同名文件：{clean_name}")

        self._check_protected(str(target), target, allow_system_read=False)
        try:
            real.rename(target)
        except OSError as exc:
            raise ApiError(500, "rename_failed", f"重命名失败：{exc}") from exc

        if self.audit is not None:
            self.audit.append("file_rename", old_path=str(real), new_path=str(target))
        return {
            "ok": True,
            "old_path": str(real),
            "new_path": str(target),
            "name": target.name,
            "source": detect_source_tag(str(target)),
        }

    # ------------------------------------------------------------------ L2 batch-move plan/apply/undo
    def plan_batch_move(self, paths: List[str], target_dir: str) -> Dict[str, Any]:
        if not isinstance(paths, list) or len(paths) == 0:
            raise BadRequest("invalid_request", "paths 不能为空")
        target_real = self.validate_path(target_dir, must_exist=False, allow_dir=True, allow_system_read=False)
        if target_real.exists() and not target_real.is_dir():
            raise BadRequest("invalid_target_dir", "目标路径不是目录")

        items: List[Dict[str, Any]] = []
        seen_dst: set = set()
        conflict_count = 0
        movable_count = 0

        for raw in paths:
            src_real = self.validate_path(str(raw), must_exist=True, allow_dir=False, allow_system_read=False)
            dst_path = target_real / src_real.name
            dst_key = str(dst_path).lower() if platform.system() == "Windows" else str(dst_path)

            conflict = False
            reason = ""
            if src_real.parent == target_real:
                conflict = True
                reason = "已在目标目录中"
            elif dst_path.exists() or dst_path.is_symlink():
                conflict = True
                reason = "目标目录已存在同名文件"
            elif dst_key in seen_dst:
                conflict = True
                reason = "批次内存在重名文件"
            seen_dst.add(dst_key)

            if conflict:
                conflict_count += 1
            else:
                movable_count += 1

            items.append(
                {
                    "src": str(src_real),
                    "dst": str(dst_path),
                    "name": src_real.name,
                    "source": detect_source_tag(str(src_real)),
                    "conflict": conflict,
                    "conflict_reason": reason,
                }
            )

        plan_id = f"plan_{uuid.uuid4().hex[:12]}"
        plan_record = {
            "plan_id": plan_id,
            "target_dir": str(target_real),
            "created_at": time.time(),
            "items": items,
            "applied": False,
        }
        with self._lock:
            self._plans[plan_id] = plan_record

        return {
            "plan_id": plan_id,
            "target_dir": str(target_real),
            "items": items,
            "total_count": len(items),
            "movable_count": movable_count,
            "conflict_count": conflict_count,
            "can_apply": movable_count > 0,
        }

    def _load_undo_log(self) -> Dict[str, Any]:
        if not self._undo_path.is_file():
            return {}
        try:
            data = json.loads(self._undo_path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def _save_undo_log(self, data: Dict[str, Any]) -> None:
        self._undo_path.parent.mkdir(parents=True, exist_ok=True)
        self._undo_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    def apply_batch_move(self, plan_id: str, confirmed: bool = True) -> Dict[str, Any]:
        if not confirmed:
            raise BadRequest("confirmation_required", "执行批量移动必须先确认")
        clean_id = str(plan_id or "").strip()
        if not clean_id:
            raise BadRequest("invalid_plan_id", "plan_id 不能为空")

        with self._lock:
            plan = self._plans.get(clean_id)
            if plan is None:
                raise ApiError(404, "plan_not_found", "移动计划不存在或已过期")
            if plan.get("applied"):
                raise ApiError(409, "plan_already_applied", "该移动计划已执行，请勿重复提交")
            plan["applied"] = True

        target_dir = Path(plan["target_dir"])
        self._check_protected(str(target_dir), target_dir, allow_system_read=False)
        target_dir.mkdir(parents=True, exist_ok=True)

        moved_records: List[Dict[str, str]] = []
        skipped_count = 0
        for item in plan["items"]:
            if item.get("conflict"):
                skipped_count += 1
                continue
            src = Path(item["src"])
            dst = Path(item["dst"])
            if not src.exists() or dst.exists():
                skipped_count += 1
                continue
            self._check_protected(str(src), src, allow_system_read=False)
            self._check_protected(str(dst), dst, allow_system_read=False)
            shutil.move(str(src), str(dst))
            moved_records.append({"src": str(src), "dst": str(dst)})

        undo_token = f"undo_{uuid.uuid4().hex[:12]}"
        with self._lock:
            undo_log = self._load_undo_log()
            undo_log[undo_token] = {
                "undo_token": undo_token,
                "plan_id": clean_id,
                "created_at": time.time(),
                "undone": False,
                "moves": moved_records,
            }
            self._save_undo_log(undo_log)

        if self.audit is not None:
            self.audit.append(
                "file_batch_move",
                plan_id=clean_id,
                moved_count=len(moved_records),
                skipped_count=skipped_count,
            )

        return {
            "ok": True,
            "plan_id": clean_id,
            "undo_token": undo_token,
            "moved_count": len(moved_records),
            "skipped_count": skipped_count,
            "items": moved_records,
        }

    def undo_batch_move(self, undo_token: str) -> Dict[str, Any]:
        clean_token = str(undo_token or "").strip()
        if not clean_token:
            raise BadRequest("invalid_undo_token", "undo_token 不能为空")

        with self._lock:
            undo_log = self._load_undo_log()
            entry = undo_log.get(clean_token)
            if entry is None:
                raise ApiError(404, "undo_token_not_found", "未找到对应的撤销记录")
            if entry.get("undone"):
                raise ApiError(409, "already_undone", "该批次移动已撤销")

            restored: List[Dict[str, str]] = []
            failed: List[Dict[str, str]] = []
            for mv in reversed(entry.get("moves") or []):
                src = Path(mv["src"])
                dst = Path(mv["dst"])
                if not dst.exists() or src.exists():
                    failed.append({"src": str(src), "dst": str(dst), "reason": "文件状态已变化"})
                    continue
                self._check_protected(str(src), src, allow_system_read=False)
                self._check_protected(str(dst), dst, allow_system_read=False)
                src.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(dst), str(src))
                restored.append({"src": str(src), "dst": str(dst)})

            entry["undone"] = True
            entry["undone_at"] = time.time()
            self._save_undo_log(undo_log)

        if self.audit is not None:
            self.audit.append(
                "file_batch_move_undo",
                undo_token=clean_token,
                restored_count=len(restored),
                failed_count=len(failed),
            )

        return {
            "ok": True,
            "undo_token": clean_token,
            "restored_count": len(restored),
            "failed_count": len(failed),
            "items": restored,
            "failed": failed,
        }

    # ------------------------------------------------------------------ L3 trash (NO permanent delete)
    def _move_to_system_trash(self, target: Path) -> str:
        if self._trash_backend is not None:
            return self._trash_backend(target)

        try:
            import send2trash  # type: ignore

            send2trash.send2trash(str(target))
            return "send2trash"
        except ImportError:
            pass

        sys_name = platform.system()
        if sys_name == "Darwin":
            try:
                script = 'on run argv\nset p to POSIX file (item 1 of argv)\ntell application "Finder" to delete p\nend run'
                res = subprocess.run(
                    ["osascript", "-e", script, str(target)],
                    shell=False,
                    capture_output=True,
                    text=True,
                    timeout=8,
                )
                if res.returncode == 0 and not target.exists():
                    return "macos_finder_trash"
            except Exception:
                pass
            trash_dir = (self._home_dir or Path.home()) / ".Trash"
            trash_dir.mkdir(parents=True, exist_ok=True)
            dst = trash_dir / target.name
            if dst.exists():
                dst = trash_dir / f"{target.stem}_{int(time.time() * 1000)}{target.suffix}"
            shutil.move(str(target), str(dst))
            return "macos_trash_fallback"

        if sys_name == "Windows":
            class _SHFILEOPSTRUCTW(ctypes.Structure):
                _fields_ = [
                    ("hwnd", ctypes.c_void_p),
                    ("wFunc", ctypes.c_uint),
                    ("pFrom", ctypes.c_wchar_p),
                    ("pTo", ctypes.c_wchar_p),
                    ("fFlags", ctypes.c_ushort),
                    ("fAnyOperationsAborted", ctypes.c_bool),
                    ("hNameMappings", ctypes.c_void_p),
                    ("lpszProgressTitle", ctypes.c_wchar_p),
                ]

            op = _SHFILEOPSTRUCTW()
            op.wFunc = 3  # FO_DELETE
            op.pFrom = f"{target}\x00\x00"
            op.fFlags = 0x0040 | 0x0010 | 0x0004  # FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT
            rc = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))  # type: ignore[attr-defined]
            if rc != 0:
                raise ApiError(500, "trash_failed", f"Windows 回收站移动失败 (code={rc})")
            return "windows_recycle_bin"

        xdg_trash = (self._home_dir or Path.home()) / ".local" / "share" / "Trash" / "files"
        xdg_trash.mkdir(parents=True, exist_ok=True)
        dst = xdg_trash / target.name
        if dst.exists():
            dst = xdg_trash / f"{target.stem}_{int(time.time() * 1000)}{target.suffix}"
        shutil.move(str(target), str(dst))
        return "xdg_trash"

    def trash(self, paths: List[str], *, confirmed: bool = False) -> Dict[str, Any]:
        if confirmed is not True:
            raise BadRequest("confirmation_required", "移至废纸篓属于高风险操作，必须携带 confirmed: true")
        if not isinstance(paths, list) or len(paths) == 0:
            raise BadRequest("invalid_request", "paths 不能为空")

        validated: List[Path] = []
        for raw in paths:
            validated.append(
                self.validate_path(str(raw), must_exist=True, allow_dir=False, allow_system_read=False)
            )

        trashed: List[Dict[str, str]] = []
        for target in validated:
            backend = self._move_to_system_trash(target)
            trashed.append({"path": str(target), "name": target.name, "backend": backend})

        if self.audit is not None:
            self.audit.append("file_trash", count=len(trashed))

        return {
            "ok": True,
            "trashed_count": len(trashed),
            "items": trashed,
        }
