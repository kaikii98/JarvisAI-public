import { execCommand } from '@/services/sandbox/sandboxBridge';

/** 预览读取体积上限：512KB。 */
export const HTML_PREVIEW_MAX_BYTES = 512 * 1024;

const WORKSPACE_PREFIX = '/workspace/';
const SAFE_PATH_RE = /^[A-Za-z0-9_\-./\u4e00-\u9fff ]+$/;
const HTML_EXT_RE = /\.html?$/i;
const WORKSPACE_HTML_REF_RE = /\/workspace\/[A-Za-z0-9_\-./\u4e00-\u9fff]+\.html?\b/gi;
const HTML_FENCE_RE = /```html[^\n]*\n([\s\S]*?)```/gi;

export type HtmlPreviewTarget =
  | { kind: 'path'; path: string; label: string }
  | { kind: 'inline'; html: string; label: string };

export class HtmlPreviewError extends Error {
  constructor(
    message: string,
    readonly code: 'invalid_path' | 'not_found' | 'too_large' | 'unsupported' | 'failed',
  ) {
    super(message);
    this.name = 'HtmlPreviewError';
  }
}

/** 校验 `/workspace/**\/*.html` 路径，拒绝越界、非法字符与非 HTML 后缀。 */
export function isSafeWorkspaceHtmlPath(path: string): boolean {
  if (typeof path !== 'string' || !path.startsWith(WORKSPACE_PREFIX)) return false;
  if (!HTML_EXT_RE.test(path) || !SAFE_PATH_RE.test(path)) return false;
  return !path.split('/').some((seg) => seg === '..');
}

export function shortenPathLabel(path: string): string {
  const parts = path.split('/').filter(Boolean);
  if (parts.length <= 3) return parts.join('/');
  return `…/${parts.slice(-2).join('/')}`;
}

/** 从消息中提取可预览 HTML：工作区路径引用与完整 ```html 代码块。 */
export function extractHtmlPreviewTargets(content: string, max = 3): HtmlPreviewTarget[] {
  if (typeof content !== 'string' || content.length === 0) return [];
  const targets: HtmlPreviewTarget[] = [];
  const seen = new Set<string>();

  for (const match of content.matchAll(WORKSPACE_HTML_REF_RE)) {
    const path = match[0];
    if (seen.has(path) || !isSafeWorkspaceHtmlPath(path)) continue;
    seen.add(path);
    targets.push({ kind: 'path', path, label: shortenPathLabel(path) });
  }
  let idx = 0;
  for (const match of content.matchAll(HTML_FENCE_RE)) {
    const html = match[1] ?? '';
    if (!/<!doctype\s+html|<html[\s>]/i.test(html)) continue;
    idx += 1;
    targets.push({ kind: 'inline', html, label: idx === 1 ? 'HTML 网页' : `HTML 网页 ${idx}` });
  }
  return targets.slice(0, max);
}

/** 通过本地沙盒（与 run_local_sandbox 同一 execCommand 通道）读取 HTML 文件。 */
export async function readWorkspaceHtml(path: string): Promise<string> {
  if (!isSafeWorkspaceHtmlPath(path)) {
    throw new HtmlPreviewError('路径不合法：仅支持 /workspace 下的 .html 文件。', 'invalid_path');
  }
  const q = `'${path.replace(/'/g, `'\\''`)}'`;
  const command =
    `[ -f ${q} ] || exit 44; S=$(wc -c < ${q}); ` +
    `[ "$S" -gt ${HTML_PREVIEW_MAX_BYTES} ] && exit 45; cat ${q}`;
  let res;
  try {
    res = await execCommand(command, 'default');
  } catch {
    throw new HtmlPreviewError('读取文件失败，请稍后重试。', 'failed');
  }
  if (res.status === 'unsupported_platform' || res.status === 'plugin_not_installed') {
    throw new HtmlPreviewError('当前环境无法访问本地沙盒，无法读取文件。', 'unsupported');
  }
  if (res.exitCode === 44) {
    throw new HtmlPreviewError('文件不存在或已被删除。', 'not_found');
  }
  if (res.exitCode === 45) {
    throw new HtmlPreviewError('文件超过 512KB，已拒绝预览。', 'too_large');
  }
  if (res.exitCode !== 0) {
    throw new HtmlPreviewError('读取文件失败，请稍后重试。', 'failed');
  }
  const html = res.stdout ?? '';
  if (html.length > HTML_PREVIEW_MAX_BYTES) {
    throw new HtmlPreviewError('文件超过 512KB，已拒绝预览。', 'too_large');
  }
  return html;
}
