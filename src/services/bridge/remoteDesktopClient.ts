import { normalizePcBridgeBaseUrl } from './bridgeClient';

export interface DesktopNodeHealth {
  status: string;
  version?: string;
  platform?: string;
  platform_label?: string;
  node_id?: string;
  device_name?: string;
}

export interface RemoteDesktopFileHit {
  path: string;
  name: string;
  kind?: string;
  source: string;
  ext: string;
  size_bytes: number;
  mtime_str: string;
  snippet: string;
  match_via: string;
}

export interface RemoteDesktopFileSearchResponse {
  query: string;
  kind: string;
  count: number;
  hits: RemoteDesktopFileHit[];
  elapsed_ms: number;
}

export interface RemoteCodexApprovalEvent {
  runId: string;
  approvalId: string;
  method: string;
  summary: string;
  riskLevel: 'L2' | 'L3';
}

export interface RemoteCodexTurnHandlers {
  onRunStarted?: (runId: string) => void;
  onDelta?: (text: string) => void;
  onApprovalRequired?: (approval: RemoteCodexApprovalEvent) => void;
  onDone?: (status: string) => void;
  onError?: (message: string) => void;
}

function buildHeaders(token?: string | null, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...extra,
  };
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (cleanToken.length > 0) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }
  return headers;
}

export async function checkDesktopNodeHealth(
  baseUrl: string,
  token?: string | null,
): Promise<DesktopNodeHealth> {
  const cleanUrl = normalizePcBridgeBaseUrl(baseUrl);
  const res = await fetch(`${cleanUrl}/api/v1/health`, {
    method: 'GET',
    headers: buildHeaders(token),
  });
  if (!res.ok) {
    throw new Error(`桌面端节点检测失败（HTTP ${res.status}）`);
  }
  return (await res.json()) as DesktopNodeHealth;
}

export async function searchDesktopFiles(
  baseUrl: string,
  token: string,
  params: { q: string; source?: string; kind?: string; limit?: number },
): Promise<RemoteDesktopFileSearchResponse> {
  const cleanUrl = normalizePcBridgeBaseUrl(baseUrl);
  const res = await fetch(`${cleanUrl}/v1/files/search`, {
    method: 'POST',
    headers: buildHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      q: params.q,
      source: params.source ?? '',
      kind: params.kind ?? 'all',
      limit: params.limit ?? 20,
    }),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error('配对令牌无效或无权限访问桌面文件接口');
  }
  if (!res.ok) {
    throw new Error(`远程文件搜索失败（HTTP ${res.status}）`);
  }
  return (await res.json()) as RemoteDesktopFileSearchResponse;
}

export async function approveDesktopCodexTurn(
  baseUrl: string,
  token: string,
  runId: string,
  approvalId: string,
  decision: 'accept' | 'decline',
): Promise<void> {
  const cleanUrl = normalizePcBridgeBaseUrl(baseUrl);
  const res = await fetch(`${cleanUrl}/v1/codex/turns/${encodeURIComponent(runId)}/approve`, {
    method: 'POST',
    headers: buildHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ approval_id: approvalId, decision }),
  });
  if (!res.ok) {
    throw new Error(`审批请求失败（HTTP ${res.status}）`);
  }
}

export async function interruptDesktopCodexTurn(
  baseUrl: string,
  token: string,
  runId: string,
): Promise<void> {
  const cleanUrl = normalizePcBridgeBaseUrl(baseUrl);
  const res = await fetch(`${cleanUrl}/v1/codex/turns/${encodeURIComponent(runId)}/interrupt`, {
    method: 'POST',
    headers: buildHeaders(token, { 'Content-Type': 'application/json' }),
    body: '{}',
  });
  if (!res.ok) {
    throw new Error(`中止任务失败（HTTP ${res.status}）`);
  }
}

function classifyCodexRisk(method: string): 'L2' | 'L3' {
  const low = method.toLowerCase();
  if (low.includes('command') || low.includes('exec') || low.includes('shell')) {
    return 'L3';
  }
  return 'L2';
}

export async function streamDesktopCodexTurn(
  baseUrl: string,
  token: string,
  params: {
    message: string;
    workspacePath?: string;
    sandboxMode?: 'read-only' | 'workspace-write' | 'danger-full-access';
  },
  handlers: RemoteCodexTurnHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const cleanUrl = normalizePcBridgeBaseUrl(baseUrl);
  const res = await fetch(`${cleanUrl}/v1/codex/turns`, {
    method: 'POST',
    headers: buildHeaders(token, {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    }),
    body: JSON.stringify({
      message: params.message,
      workspace_path: params.workspacePath || undefined,
      sandbox_mode: params.sandboxMode ?? 'workspace-write',
      approval_policy: 'on-request',
    }),
    signal,
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error('配对令牌无效或无权调用桌面端 Codex');
  }
  if (!res.ok || !res.body) {
    throw new Error(`Codex 任务下发失败（HTTP ${res.status}）`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processBlock = (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === 'run_started' && typeof payload.run_id === 'string') {
      handlers.onRunStarted?.(payload.run_id);
    } else if (eventName === 'answer_delta' && typeof payload.delta === 'string') {
      handlers.onDelta?.(payload.delta);
    } else if (eventName === 'approval_required') {
      const runId = String(payload.run_id ?? '');
      const approvalId = String(payload.approval_id ?? '');
      const method = String(payload.method ?? 'workspace_write');
      const summary = String(payload.summary ?? '桌面端 Codex 请求高风险操作审批');
      handlers.onApprovalRequired?.({
        runId,
        approvalId,
        method,
        summary,
        riskLevel: classifyCodexRisk(method),
      });
    } else if (eventName === 'error') {
      handlers.onError?.(String(payload.message ?? '桌面端 Codex 执行出错'));
    } else if (eventName === 'done') {
      handlers.onDone?.(String(payload.status ?? 'completed'));
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      processBlock(block);
      idx = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim().length > 0) {
    processBlock(buffer);
  }
}
