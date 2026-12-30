import type { AdapterContentPart } from '@/services/multimodal/types';
import type { AdapterMessage } from '@/services/providers/openAICompatibleAdapter';

const OUTBOUND_SECRET_PLACEHOLDER = '[REDACTED_SECRET]';

const OUTBOUND_SECRET_PATTERNS: readonly { pattern: RegExp; replacement: string }[] = [
  {
    pattern: /\bjv-live-[A-Za-z0-9_-]{8,}\b/g,
    replacement: 'jv-live-***',
  },
  {
    pattern: /\bsk-[A-Za-z0-9_-]{8,}\b/g,
    replacement: 'sk-***',
  },
  {
    pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    replacement: 'AIza***',
  },
  {
    pattern: /\bghp_[A-Za-z0-9]{20,}\b/g,
    replacement: 'ghp_***',
  },
  {
    pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi,
    replacement: 'Bearer ***',
  },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: OUTBOUND_SECRET_PLACEHOLDER,
  },
];

/**
 * 对发往云端模型的文本副本进行敏感凭据脱敏，绝不修改原始本地消息或沙盒命令。
 */
export function redactOutboundSecrets(input: string): string {
  if (!input) {
    return input;
  }
  let result = input;
  for (const { pattern, replacement } of OUTBOUND_SECRET_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

function sanitizeMessageContent(
  content: AdapterMessage['content'],
): AdapterMessage['content'] {
  if (typeof content === 'string') {
    return redactOutboundSecrets(content);
  }
  if (!Array.isArray(content)) {
    return content;
  }
  return content.map((part): AdapterContentPart => {
    if (part.type === 'text') {
      return {
        type: 'text',
        text: redactOutboundSecrets(part.text),
      };
    }
    return part;
  });
}

/**
 * 返回脱敏后的出站消息副本，确保 sk- / jv-live- / AIza / ghp_ / Bearer / JWT 不外泄到云端 API。
 */
export function sanitizeOutboundMessages(
  messages: readonly AdapterMessage[],
): AdapterMessage[] {
  return messages.map((msg) => {
    const sanitized: AdapterMessage = {
      ...msg,
      content: sanitizeMessageContent(msg.content),
    };
    if (msg.tool_calls && msg.tool_calls.length > 0) {
      sanitized.tool_calls = msg.tool_calls.map((call) => ({
        ...call,
        function: {
          ...call.function,
          arguments: redactOutboundSecrets(call.function.arguments),
        },
      }));
    }
    return sanitized;
  });
}
