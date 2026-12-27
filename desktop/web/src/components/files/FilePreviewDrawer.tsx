import type { FilePreviewResponse } from "../../api/types";
import { Spinner } from "../ui";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function FilePreviewDrawer({
  open,
  loading,
  preview,
  onClose,
  onReveal,
  onCopyPath,
  onSendToCodex,
  onRename,
  onTrash,
}: {
  open: boolean;
  loading: boolean;
  preview: FilePreviewResponse | null;
  onClose: () => void;
  onReveal: (path: string) => void;
  onCopyPath: (path: string) => void;
  onSendToCodex: (path: string) => void;
  onRename: (path: string, currentName: string) => void;
  onTrash: (path: string, name: string) => void;
}) {
  if (!open) return null;

  return (
    <aside className="fm-drawer" aria-label="文件安全只读预览">
      <div className="fm-drawer-head">
        <div className="fm-drawer-title-wrap">
          <strong className="fm-drawer-title">{preview?.name || "文件预览"}</strong>
          {preview && (
            <span className="fm-drawer-sub mono">
              {preview.source} · {formatBytes(preview.size_bytes)} · {preview.mtime_str}
            </span>
          )}
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          关闭
        </button>
      </div>

      {loading ? (
        <div className="fm-drawer-body">
          <Spinner />
        </div>
      ) : !preview ? (
        <div className="fm-drawer-body">
          <p className="faint">请选择左侧搜索结果中的文件进行预览。</p>
        </div>
      ) : (
        <div className="fm-drawer-body">
          <div className="fm-meta-grid mono">
            <div>路径：{preview.path}</div>
            <div>类型：{preview.mime_type}</div>
            {preview.kind === "image" && preview.width && preview.height && (
              <div>
                尺寸：{preview.width} × {preview.height}
              </div>
            )}
          </div>

          <div className="fm-drawer-actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onReveal(preview.path)}
            >
              打开目录
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onCopyPath(preview.path)}
            >
              复制路径
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onSendToCodex(preview.path)}
            >
              交给 Codex
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onRename(preview.path, preview.name)}
            >
              重命名
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onTrash(preview.path, preview.name)}
            >
              移至废纸篓
            </button>
          </div>

          {preview.kind === "image" ? (
            <div className="fm-image-box">
              {preview.thumbnail_url ? (
                <img
                  src={preview.thumbnail_url}
                  alt={preview.name}
                  className="fm-image-preview"
                />
              ) : (
                <div className="faint">图片元信息已就绪，暂未生成缩略图流。</div>
              )}
            </div>
          ) : (
            <div className="fm-code-wrap">
              {preview.truncated && (
                <div className="fm-truncated-note">
                  仅展示前 200 KB 安全只读内容（已截断）
                </div>
              )}
              <pre className="fm-code-pre mono">{preview.content || "(空文件)"}</pre>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
