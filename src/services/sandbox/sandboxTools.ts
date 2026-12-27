import { Platform } from 'react-native';
import {
  cancelCommand,
  execCommand,
  execInPlugin,
  getPluginStatus,
  listWorkspaceFiles,
  readWorkspaceFile,
  startAgentForegroundService,
  stopAgentForegroundService,
  writeWorkspaceFile,
} from '@/services/sandbox/sandboxBridge';
import { useSandboxStore } from '@/stores/sandboxStore';
import {
  ToolExecutionError,
  type AgentTool,
  type ToolExecutionContext,
  type ToolExecutionResult,
} from '@/types/tools';

export interface LinuxFileOpsArgs {
  action: 'list' | 'read' | 'write';
  path?: string;
  content?: string;
}

export interface LinuxExecArgs {
  command: string;
  cwd?: string;
}

function assertCodingModeEnabled(): void {
  if (!useSandboxStore.getState().codingModeEnabled) {
    throw new ToolExecutionError(
      '随身编程沙盒模式未开启，请先在对话页开启「随身编程沙盒」开关。',
      'not_configured',
    );
  }
}

export async function executeLinuxFileOps(
  args: Record<string, unknown>,
  context: ToolExecutionContext,
): Promise<ToolExecutionResult> {
  if (context.signal.aborted) {
    throw new ToolExecutionError('沙盒文件操作已中止。', 'aborted');
  }
  assertCodingModeEnabled();

  const action = String(args.action ?? '').trim() as LinuxFileOpsArgs['action'];
  const relPath = typeof args.path === 'string' ? args.path.trim() : '';

  if (action === 'list') {
    const entries = await listWorkspaceFiles(relPath);
    return {
      content: JSON.stringify({ action: 'list', path: relPath || '/', entries }, null, 2),
      summary: `列出 /workspace${relPath ? `/${relPath}` : ''}（${entries.length} 项）`,
    };
  }

  if (action === 'read') {
    if (!relPath) {
      throw new ToolExecutionError('read 操作必须提供 path。', 'invalid_arguments');
    }
    const content = await readWorkspaceFile(relPath);
    return {
      content: JSON.stringify({ action: 'read', path: relPath, content }, null, 2),
      summary: `读取 ${relPath}`,
    };
  }

  if (action === 'write') {
    if (!relPath) {
      throw new ToolExecutionError('write 操作必须提供 path。', 'invalid_arguments');
    }
    if (typeof args.content !== 'string') {
      throw new ToolExecutionError('write 操作必须提供字符串 content。', 'invalid_arguments');
    }
    const res = await writeWorkspaceFile(relPath, args.content);
    return {
      content: JSON.stringify({ action: 'write', ...res }, null, 2),
      summary: `写入 ${res.path}（${res.bytes} B）`,
    };
  }

  throw new ToolExecutionError(
    `不支持的 linux_file_ops action：${action}（仅支持 list / read / write）`,
    'invalid_arguments',
  );
}

export async function executeLinuxExec(
  args: Record<string, unknown>,
  context: ToolExecutionContext,
): Promise<ToolExecutionResult> {
  if (context.signal.aborted) {
    throw new ToolExecutionError('沙盒命令执行已中止。', 'aborted');
  }
  assertCodingModeEnabled();

  const command = String(args.command ?? '').trim();
  if (!command) {
    throw new ToolExecutionError('linux_exec 必须提供非空 command。', 'invalid_arguments');
  }
  const cwd = typeof args.cwd === 'string' ? args.cwd.trim() : '';

  const onAbort = () => {
    void stopAgentForegroundService();
  };
  context.signal.addEventListener('abort', onAbort, { once: true });

  await startAgentForegroundService(`执行沙盒命令：${command.slice(0, 36)}`);
  try {
    const res = await execInPlugin(command, cwd);
    return {
      content: JSON.stringify(res, null, 2),
      summary:
        res.status === 'plugin_not_installed'
          ? 'Mini-Linux 插件未安装'
          : `退出码 ${res.exitCode}`,
    };
  } finally {
    context.signal.removeEventListener('abort', onAbort);
    await stopAgentForegroundService();
  }
}

export const SANDBOX_OUTPUT_MAX_CHARS = 4_000;
export const DEFAULT_LOCAL_SANDBOX_TIMEOUT_MS = 30_000;

const DANGEROUS_COMMAND_PATTERNS: readonly RegExp[] = [
  /\brm\s+-[a-zA-Z]*[rR][a-zA-Z]*f[a-zA-Z]*\s+(\/|\*|\.\.|~|\.)(?:\s|$|\/)/,
  /\brm\s+-[a-zA-Z]*f[a-zA-Z]*[rR][a-zA-Z]*\s+(\/|\*|\.\.|~|\.)(?:\s|$|\/)/,
  /\brm\s+-rf\s+\//i,
  /\bmkfs(\.[a-z0-9]+)?\b/i,
  /\bdd\s+if=/i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;?\s*:/,
  /\b(shutdown|reboot|poweroff|halt)\b/i,
  /\bchmod\s+-R\s+777\s+\//i,
  />\s*\/dev\/sd[a-z]/i,
  /\b(fdisk|parted)\b/i,
];

/**
 * 校验相对工作区名称，拒绝绝对路径、`..`、`~` 及空字节。
 */
export function validateRelativeWorkspaceName(workspace?: unknown): string {
  if (workspace === undefined || workspace === null) {
    return 'default';
  }
  if (typeof workspace !== 'string') {
    throw new ToolExecutionError('workspace 必须是字符串。', 'invalid_arguments');
  }
  const trimmed = workspace.trim();
  if (trimmed.length === 0) {
    return 'default';
  }
  if (
    trimmed.includes('\0') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    trimmed.startsWith('~') ||
    /^[a-zA-Z]:/.test(trimmed) ||
    trimmed.split(/[\\/]/).some((seg) => seg === '..')
  ) {
    throw new ToolExecutionError(
      'workspace 必须是安全的相对目录名，禁止绝对路径或包含 ".."。',
      'invalid_arguments',
    );
  }
  return trimmed;
}

export function isDangerousSandboxCommand(command: string): boolean {
  const normalized = command.trim();
  return DANGEROUS_COMMAND_PATTERNS.some((pattern) => pattern.test(normalized));
}

function truncateSandboxOutput(text: string, maxChars = SANDBOX_OUTPUT_MAX_CHARS): string {
  if (text.length <= maxChars) {
    return text;
  }
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n... [已截断 ${omitted} 字符]`;
}

export async function isLocalSandboxToolAvailable(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return false;
  }
  try {
    const status = await getPluginStatus();
    return status.rootfsReady === true;
  } catch {
    return false;
  }
}

export interface RunLocalSandboxDeps {
  confirmDangerousCommand?: (command: string) => Promise<boolean>;
}

export function createRunLocalSandboxTool(
  deps?: RunLocalSandboxDeps,
): AgentTool<Record<string, unknown>> {
  return {
    name: 'run_local_sandbox',
    description:
      '在用户手机本地 Android Mini-Linux 沙盒（Python 3.12 / Node 22 / Git）中执行命令并返回输出。适用于本地跑脚本、计算、代码验证等任务。',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: '要在本地 Mini-Linux 沙盒中执行的 Shell 命令',
        },
        workspace: {
          type: 'string',
          description: '可选的相对工作区名称（默认 "default"，禁止绝对路径与 ".."）',
        },
        summary: {
          type: 'string',
          description: '简短中文说明本次本地运行的目的，用于向用户展示',
        },
      },
      required: ['command'],
      additionalProperties: false,
    },
    timeoutMs: DEFAULT_LOCAL_SANDBOX_TIMEOUT_MS,
    async execute(
      args: Record<string, unknown>,
      context: ToolExecutionContext,
    ): Promise<ToolExecutionResult> {
      if (context.signal.aborted) {
        throw new ToolExecutionError('本地沙盒执行已中止。', 'aborted');
      }

      const command = typeof args.command === 'string' ? args.command.trim() : '';
      if (!command) {
        throw new ToolExecutionError('run_local_sandbox 必须提供非空 command。', 'invalid_arguments');
      }

      const workspace = validateRelativeWorkspaceName(args.workspace);

      if (isDangerousSandboxCommand(command)) {
        if (deps?.confirmDangerousCommand) {
          const approved = await deps.confirmDangerousCommand(command);
          if (!approved) {
            throw new ToolExecutionError('用户拒绝执行高危本地沙盒命令。', 'aborted');
          }
        } else {
          throw new ToolExecutionError(
            '出于安全保护，已拦截高危破坏性命令（如全盘删除、格式化或系统关机指令）。',
            'invalid_arguments',
          );
        }
      }

      const onAbort = () => {
        void cancelCommand();
      };
      context.signal.addEventListener('abort', onAbort, { once: true });

      try {
        const res = await new Promise<Awaited<ReturnType<typeof execCommand>>>(
          (resolve, reject) => {
            if (context.signal.aborted) {
              reject(new ToolExecutionError('本地沙盒执行已中止。', 'aborted'));
              return;
            }
            const abortHandler = () => {
              reject(new ToolExecutionError('本地沙盒执行已中止或超时。', 'aborted'));
            };
            context.signal.addEventListener('abort', abortHandler, { once: true });
            execCommand(command, workspace)
              .then((execRes) => {
                context.signal.removeEventListener('abort', abortHandler);
                resolve(execRes);
              })
              .catch((err) => {
                context.signal.removeEventListener('abort', abortHandler);
                reject(err);
              });
          },
        );

        const stdout = truncateSandboxOutput(res.stdout ?? '');
        const stderr = truncateSandboxOutput(res.stderr ?? '');
        const combinedPreview = [stdout.trim(), stderr.trim()]
          .filter(Boolean)
          .join('\n')
          .trim();
        const preview =
          combinedPreview.length > 0
            ? truncateSandboxOutput(combinedPreview, 1200)
            : `退出码 ${res.exitCode}`;

        return {
          content: JSON.stringify(
            {
              status: res.status,
              exitCode: res.exitCode,
              workspace,
              stdout,
              stderr,
            },
            null,
            2,
          ),
          summary: res.exitCode === 0 ? '本地执行完成' : `退出码 ${res.exitCode}`,
          outputPreview: preview,
        };
      } finally {
        context.signal.removeEventListener('abort', onAbort);
      }
    },
  };
}

export async function resolveLocalSandboxTools(): Promise<readonly AgentTool[]> {
  const available = await isLocalSandboxToolAvailable();
  return available ? [createRunLocalSandboxTool()] : [];
}
