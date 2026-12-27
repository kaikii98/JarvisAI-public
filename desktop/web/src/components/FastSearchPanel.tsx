import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  FastIndexStatus,
  FastSearchHit,
  FileDiffResponse,
  FilePreviewResponse,
  SearchRootItem,
} from "../api/types";
import { useApp } from "../context";
import FileBatchActionBar from "./files/FileBatchActionBar";
import FilePreviewDrawer from "./files/FilePreviewDrawer";
import { Empty, Modal, Spinner } from "./ui";

const SOURCE_FILTERS = ["全部", "桌面", "下载", "微信", "企微", "文档"];
const TYPE_FILTERS: { id: string; label: string; kind: string; exts?: string[] }[] = [
  { id: "all", label: "全部类型", kind: "all" },
  { id: "doc", label: "文档", kind: "doc" },
  { id: "code", label: "代码/配置", kind: "all", exts: [".py", ".ts", ".tsx", ".js", ".jsx", ".json", ".yaml", ".yml", ".md"] },
  { id: "table", label: "表格/数据", kind: "all", exts: [".csv", ".tsv", ".xlsx", ".xls", ".json"] },
  { id: "image", label: "图片", kind: "image" },
];

export default function FastSearchPanel() {
  const { client, notify } = useApp();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("全部");
  const [typeFilter, setTypeFilter] = useState("all");
  const [dedupe, setDedupe] = useState(true);
  const [clusterVersions, setClusterVersions] = useState(true);
  const [loading, setLoading] = useState(false);
  const [hits, setHits] = useState<FastSearchHit[]>([]);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [parsedLabels, setParsedLabels] = useState<string[]>([]);

  const [status, setStatus] = useState<FastIndexStatus | null>(null);
  const [rootsOpen, setRootsOpen] = useState(false);
  const [roots, setRoots] = useState<SearchRootItem[]>([]);
  const [newRoot, setNewRoot] = useState("");

  const [expandedVersions, setExpandedVersions] = useState<Record<string, boolean>>({});
  const [diffModal, setDiffModal] = useState<FileDiffResponse | null>(null);

  // File manager states
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<FilePreviewResponse | null>(null);

  const [renameTarget, setRenameTarget] = useState<{ path: string; name: string } | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [singleTrashTarget, setSingleTrashTarget] = useState<{ path: string; name: string } | null>(null);

  const [undoToken, setUndoToken] = useState<string | null>(null);
  const [undoMovedCount, setUndoMovedCount] = useState(0);

  const debounceRef = useRef<number | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const s = await client.fileIndexStatus();
      setStatus(s);
    } catch {
      /* ignore */
    }
  }, [client]);

  const loadRoots = useCallback(async () => {
    try {
      const res = await client.fileRoots();
      setRoots(res.roots ?? []);
    } catch (err) {
      notify("error", (err as Error).message);
    }
  }, [client, notify]);

  useEffect(() => {
    void loadStatus();
    void loadRoots();
  }, [loadRoots, loadStatus]);

  useEffect(() => {
    if (!status || status.phase === "done" || status.phase === "idle") return;
    const id = window.setTimeout(() => void loadStatus(), 1200);
    return () => window.clearTimeout(id);
  }, [loadStatus, status]);

  const activeTypeCfg = useMemo(
    () => TYPE_FILTERS.find((t) => t.id === typeFilter) ?? TYPE_FILTERS[0],
    [typeFilter],
  );

  const runSearch = useCallback(
    async (qText: string, src: string, dd: boolean, cv: boolean, kindParam: string) => {
      const clean = qText.trim();
      if (!clean && src === "全部" && kindParam === "all") {
        setHits([]);
        setElapsedMs(null);
        setParsedLabels([]);
        return;
      }
      setLoading(true);
      try {
        const res = await client.searchFiles({
          q: clean,
          kind: kindParam,
          limit: 40,
          source: src === "全部" ? "" : src,
          dedupe: dd,
          cluster_versions: cv,
        });
        setHits(res.hits ?? res.items ?? []);
        setElapsedMs(res.elapsed_ms ?? 0);
        setParsedLabels(res.parsed_labels ?? []);
      } catch (err) {
        notify("error", (err as Error).message);
      } finally {
        setLoading(false);
        void loadStatus();
      }
    },
    [client, loadStatus, notify],
  );

  useEffect(() => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind);
    }, 180);
    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    };
  }, [activeTypeCfg.kind, clusterVersions, dedupe, query, runSearch, source]);

  const displayedHits = useMemo(() => {
    if (!activeTypeCfg.exts || activeTypeCfg.exts.length === 0) return hits;
    const allow = new Set(activeTypeCfg.exts);
    return hits.filter((h) => allow.has((h.ext || "").toLowerCase()));
  }, [activeTypeCfg.exts, hits]);

  const handleAddRoot = async () => {
    const clean = newRoot.trim();
    if (!clean) return;
    try {
      const res = await client.addFileRoot(clean);
      setRoots(res.roots ?? []);
      setNewRoot("");
      notify("ok", res.message || "已添加搜索目录");
      await loadStatus();
      await runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind);
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const handleRemoveRoot = async (path: string) => {
    try {
      const res = await client.removeFileRoot(path);
      setRoots(res.roots ?? []);
      notify("ok", res.message || "已移除搜索目录");
      await loadStatus();
      await runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind);
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const handleRescan = async () => {
    try {
      const res = await client.rescanFileRoots();
      notify("ok", `已重扫：发现 ${res.discovered} 个文档（${res.elapsed_ms} ms）`);
      await loadStatus();
      await runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind);
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const handlePreview = async (path: string) => {
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      const res = await client.previewFile(path);
      setPreviewData(res);
    } catch (err) {
      notify("error", (err as Error).message);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleReveal = async (path: string) => {
    try {
      const res = await client.revealFile(path);
      notify("ok", res.message || "已在文件管理器中定位");
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const handleCopyPath = async (path: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(path);
        notify("ok", "已复制文件路径到剪贴板");
      } else {
        await client.copyFile(path);
        notify("ok", "已复制文件");
      }
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const handleSendToCodex = (paths: string[]) => {
    if (paths.length === 0) return;
    window.dispatchEvent(
      new CustomEvent("jarvis:open-codex", {
        detail: {
          prompt: "请结合以下本地文件上下文进行分析与处理：",
          filePaths: paths,
        },
      }),
    );
    notify("ok", `已将 ${paths.length} 个文件路径注入 Codex 工作台`);
  };

  const handleConfirmRename = async () => {
    if (!renameTarget) return;
    const nextName = renameInput.trim();
    if (!nextName) return;
    try {
      const res = await client.renameFile(renameTarget.path, nextName);
      notify("ok", `已重命名为 ${res.name}`);
      setRenameTarget(null);
      setRenameInput("");
      await client.rescanFileRoots();
      await runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind);
      if (previewData?.path === res.old_path) {
        void handlePreview(res.new_path);
      }
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const handleTrashPaths = async (paths: string[]) => {
    if (paths.length === 0) return;
    try {
      const res = await client.trashFiles(paths, true);
      notify("ok", `已将 ${res.trashed_count} 个文件移至系统废纸篓`);
      setSelectedPaths((prev) => prev.filter((p) => !paths.includes(p)));
      if (previewData && paths.includes(previewData.path)) {
        setPreviewOpen(false);
        setPreviewData(null);
      }
      await client.rescanFileRoots();
      await runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind);
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const handlePlanMove = async (paths: string[], targetDir: string) => {
    try {
      return await client.planBatchMove(paths, targetDir);
    } catch (err) {
      notify("error", (err as Error).message);
      return null;
    }
  };

  const handleApplyMove = async (planId: string) => {
    try {
      const res = await client.applyBatchMove(planId, true);
      setUndoToken(res.undo_token);
      setUndoMovedCount(res.moved_count);
      setSelectedPaths([]);
      notify("ok", `已移动 ${res.moved_count} 个文件（可一键撤销）`);
      await client.rescanFileRoots();
      await runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind);
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const handleUndoMove = async (token: string) => {
    try {
      const res = await client.undoBatchMove(token);
      setUndoToken(null);
      setUndoMovedCount(0);
      notify("ok", `已逆序还原 ${res.restored_count} 个文件`);
      await client.rescanFileRoots();
      await runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind);
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const handleDiff = async (pathA: string, pathB: string) => {
    try {
      setDiffModal(await client.diffFiles(pathA, pathB));
    } catch (err) {
      notify("error", (err as Error).message);
    }
  };

  const toggleSelect = (path: string) => {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
  };

  const toggleSelectAll = () => {
    if (displayedHits.length === 0) return;
    if (selectedPaths.length === displayedHits.length) {
      setSelectedPaths([]);
    } else {
      setSelectedPaths(displayedHits.map((h) => h.path));
    }
  };

  const phaseText = !status
    ? "索引状态加载中…"
    : status.phase === "phase1_scanning"
      ? "正在扫描文件名…"
      : status.phase === "phase2_extracting" || status.phase === "phase1_ready"
        ? `后台提正文中 (${status.content_done}/${status.total_files})`
        : `索引就绪 · ${status.total_files} 文件 / ${status.unique_hashes} 独立内容`;

  return (
    <div className={`fs-shell ${previewOpen ? "has-drawer" : ""}`}>
      <div className="fs-root">
        <div className="fs-head">
          <div>
            <strong className="fs-title">极速搜文件 × 文件管理</strong>
            <span className="fs-sub">
              本地索引秒搜 · 安全只读预览 · Dry-Run 批量移动与撤销 · 系统废纸篓保护
            </span>
          </div>
          <div className="fs-head-actions">
            <span className="fs-status mono">{phaseText}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setRootsOpen((v) => !v)}
            >
              管理搜索目录 ({roots.length})
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void handleRescan()}>
              重新扫描
            </button>
          </div>
        </div>

        {rootsOpen && (
          <div className="fs-roots-panel">
            <div className="fs-roots-add">
              <input
                type="text"
                className="input"
                placeholder="输入文件夹路径，例如 ~/Downloads 或 ~/Documents"
                value={newRoot}
                onChange={(e) => setNewRoot(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleAddRoot();
                }}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleAddRoot()}
              >
                添加并扫描
              </button>
            </div>
            <div className="fs-roots-list">
              {roots.map((r) => (
                <div key={r.path} className="fs-root-item">
                  <div className="fs-root-meta">
                    <span className="fs-pill">{r.source}</span>
                    <span className="mono fs-root-path">{r.path}</span>
                    {!r.exists && <span className="fs-missing">(目录不存在)</span>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void handleRemoveRoot(r.path)}
                  >
                    移除
                  </button>
                </div>
              ))}
              {roots.length === 0 && <Empty>尚未添加任何搜索目录</Empty>}
            </div>
          </div>
        )}

        <div className="fs-search-row">
          <input
            type="search"
            className="input fs-search-input"
            placeholder="试试：bjd / 今天 企微 / 报销 excel / 会议纪要"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                void runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind);
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              void runSearch(query, source, dedupe, clusterVersions, activeTypeCfg.kind)
            }
          >
            秒搜
          </button>
        </div>

        <div className="fs-filter-bar">
          <div className="fs-chips">
            {SOURCE_FILTERS.map((item) => (
              <button
                key={item}
                type="button"
                className={`fs-chip ${source === item ? "is-active" : ""}`}
                onClick={() => setSource(item)}
              >
                {item}
              </button>
            ))}
          </div>
          <div className="fs-toggles">
            <label className="fs-toggle">
              <input
                type="checkbox"
                checked={dedupe}
                onChange={(e) => setDedupe(e.target.checked)}
              />
              <span>内容去重</span>
            </label>
            <label className="fs-toggle">
              <input
                type="checkbox"
                checked={clusterVersions}
                onChange={(e) => setClusterVersions(e.target.checked)}
              />
              <span>版本折叠</span>
            </label>
          </div>
        </div>

        <div className="fs-filter-bar">
          <div className="fs-chips">
            {TYPE_FILTERS.map((tf) => (
              <button
                key={tf.id}
                type="button"
                className={`fs-chip ${typeFilter === tf.id ? "is-active" : ""}`}
                onClick={() => setTypeFilter(tf.id)}
              >
                {tf.label}
              </button>
            ))}
          </div>
          {displayedHits.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={toggleSelectAll}>
              {selectedPaths.length === displayedHits.length ? "取消全选" : "全选当前结果"}
            </button>
          )}
        </div>

        <div className="fs-meta-bar">
          {elapsedMs !== null ? (
            <span>
              召回 {displayedHits.length} 条 · 耗时 <span className="mono">{elapsedMs} ms</span>
            </span>
          ) : (
            <span>输入文件名、拼音首字母、正文关键词，或点击来源/类型胶囊开始筛选</span>
          )}
          {parsedLabels.map((lb) => (
            <span key={lb} className="fs-parsed-tag">
              {lb}
            </span>
          ))}
        </div>

        {loading && displayedHits.length === 0 ? (
          <Spinner />
        ) : displayedHits.length === 0 && (query.trim() || source !== "全部" || typeFilter !== "all") ? (
          <Empty>未命中匹配文件，可尝试切换来源/类型或添加更多搜索目录</Empty>
        ) : (
          <div className="fs-results">
            {displayedHits.map((hit) => {
              const verOpen = Boolean(expandedVersions[hit.path]);
              const sources = hit.duplicate_sources?.length ? hit.duplicate_sources : [hit.source];
              const dupCount = hit.duplicate_paths?.length ?? 1;
              const isSelected = selectedPaths.includes(hit.path);
              return (
                <article
                  key={hit.path}
                  className={`fs-card ${isSelected ? "is-selected" : ""}`}
                >
                  <div className="fs-card-top">
                    <div className="fs-card-title-row">
                      <input
                        type="checkbox"
                        className="fm-checkbox"
                        aria-label={`选择 ${hit.name}`}
                        checked={isSelected}
                        onChange={() => toggleSelect(hit.path)}
                      />
                      {sources.map((src) => (
                        <span key={src} className="fs-pill fs-pill-solid">
                          {src}
                        </span>
                      ))}
                      {dupCount > 1 && (
                        <span className="fs-pill">已合并 {dupCount} 份副本</span>
                      )}
                      <strong className="fs-filename">{hit.name}</strong>
                    </div>
                    <span className="fs-via mono">
                      {hit.match_via} · {hit.mtime_str}
                    </span>
                  </div>

                  <div className="fs-path mono">{hit.path}</div>
                  <div className="fs-snippet">{hit.snippet}</div>

                  <div className="fs-actions fm-hover-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handlePreview(hit.path)}
                    >
                      预览
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void handleReveal(hit.path)}
                    >
                      打开目录
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void handleCopyPath(hit.path)}
                    >
                      复制路径
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleSendToCodex([hit.path])}
                    >
                      交给 Codex
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setRenameTarget({ path: hit.path, name: hit.name });
                        setRenameInput(hit.name);
                      }}
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setSingleTrashTarget({ path: hit.path, name: hit.name })}
                    >
                      移至废纸篓
                    </button>
                    {hit.other_versions && hit.other_versions.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() =>
                          setExpandedVersions((prev) => ({
                            ...prev,
                            [hit.path]: !prev[hit.path],
                          }))
                        }
                      >
                        {verOpen
                          ? "收起历史版本"
                          : `展开历史版本 (${hit.other_versions.length})`}
                      </button>
                    )}
                  </div>

                  {verOpen && hit.other_versions?.length > 0 && (
                    <div className="fs-versions">
                      {hit.other_versions.map((ver) => (
                        <div key={ver.path} className="fs-version-row">
                          <span className="fs-version-name">
                            [{ver.source}] {ver.name}{" "}
                            <span className="faint mono">({ver.mtime_str})</span>
                          </span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => void handleDiff(ver.path, hit.path)}
                          >
                            对比差异
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        <FileBatchActionBar
          selectedPaths={selectedPaths}
          undoToken={undoToken}
          undoMovedCount={undoMovedCount}
          onClearSelection={() => setSelectedPaths([])}
          onSendSelectedToCodex={handleSendToCodex}
          onPlanMove={handlePlanMove}
          onApplyMove={handleApplyMove}
          onUndoMove={handleUndoMove}
          onDismissUndo={() => {
            setUndoToken(null);
            setUndoMovedCount(0);
          }}
          onTrashSelected={handleTrashPaths}
        />
      </div>

      <FilePreviewDrawer
        open={previewOpen}
        loading={previewLoading}
        preview={previewData}
        onClose={() => setPreviewOpen(false)}
        onReveal={(p) => void handleReveal(p)}
        onCopyPath={(p) => void handleCopyPath(p)}
        onSendToCodex={(p) => handleSendToCodex([p])}
        onRename={(p, name) => {
          setRenameTarget({ path: p, name });
          setRenameInput(name);
        }}
        onTrash={(p, name) => setSingleTrashTarget({ path: p, name })}
      />

      {renameTarget && (
        <Modal title="同目录安全重命名" onClose={() => setRenameTarget(null)}>
          <div className="fm-modal-stack">
            <div className="faint mono">{renameTarget.path}</div>
            <input
              type="text"
              className="input"
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleConfirmRename();
              }}
            />
            <div className="fm-modal-footer">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setRenameTarget(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!renameInput.trim()}
                onClick={() => void handleConfirmRename()}
              >
                确认重命名
              </button>
            </div>
          </div>
        </Modal>
      )}

      {singleTrashTarget && (
        <Modal title="确认移至系统废纸篓" onClose={() => setSingleTrashTarget(null)}>
          <div className="fm-modal-stack">
            <p>
              确定将 <strong>{singleTrashTarget.name}</strong> 移至系统废纸篓/回收站吗？
            </p>
            <div className="faint mono">{singleTrashTarget.path}</div>
            <div className="fm-modal-footer">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSingleTrashTarget(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  const target = singleTrashTarget.path;
                  setSingleTrashTarget(null);
                  void handleTrashPaths([target]);
                }}
              >
                确认移至废纸篓
              </button>
            </div>
          </div>
        </Modal>
      )}

      {diffModal && (
        <Modal
          title={`版本差异对比：${diffModal.file_a} → ${diffModal.file_b}`}
          onClose={() => setDiffModal(null)}
        >
          <pre className="fs-diff-pre mono">{diffModal.diff}</pre>
        </Modal>
      )}
    </div>
  );
}
