import type { AdapterMessage } from '@/services/providers/openAICompatibleAdapter';

const MISSING_TOOL_RESULT_PAYLOAD = JSON.stringify({
  error: 'tool_result_missing',
  repaired: true,
});

/**
 * 修复发往云端模型前的 tool_calls / tool 回执时序：
 * 1. 剔除没有前置 assistant(tool_calls) 的孤儿 tool 消息或重复回执；
 * 2. 若图片/user 等消息插队到 assistant(tool_calls) 与其 tool 回执之间，将匹配回执归拢到 assistant 之后；
 * 3. 若 assistant(tool_calls) 缺失部分 tool_call_id 回执，自动补齐合成回执，避免上游返回 HTTP 400。
 */
export function repairToolCallSequence(
  messages: readonly AdapterMessage[],
): AdapterMessage[] {
  const result: AdapterMessage[] = [];
  let i = 0;

  while (i < messages.length) {
    const current = messages[i];
    if (!current) {
      i += 1;
      continue;
    }

    if (current.role === 'tool') {
      // 孤儿 tool 消息直接跳过
      i += 1;
      continue;
    }

    if (
      current.role === 'assistant' &&
      current.tool_calls &&
      current.tool_calls.length > 0
    ) {
      result.push(current);

      const expectedIds = current.tool_calls.map((call) => call.id);
      const expectedSet = new Set(expectedIds);
      const nameById = new Map<string, string>(
        current.tool_calls.map((call) => [call.id, call.function.name]),
      );
      const matchedById = new Map<string, AdapterMessage>();
      const deferredNonTool: AdapterMessage[] = [];

      let j = i + 1;
      while (j < messages.length) {
        const next = messages[j];
        if (!next) {
          j += 1;
          continue;
        }
        // 遇到下一条带 tool_calls 的 assistant 时，停止收集当前批次
        if (
          next.role === 'assistant' &&
          next.tool_calls &&
          next.tool_calls.length > 0
        ) {
          break;
        }
        if (next.role === 'tool') {
          const callId = next.tool_call_id ?? '';
          if (expectedSet.has(callId) && !matchedById.has(callId)) {
            matchedById.set(callId, next);
          }
          // 属于其他批次或重复的 tool 消息直接丢弃
          j += 1;
          continue;
        }
        // user / image / 普通 assistant 消息先暂存，确保所有 tool 回执紧贴在 assistant(tool_calls) 之后
        deferredNonTool.push(next);
        if (matchedById.size === expectedSet.size) {
          j += 1;
          break;
        }
        j += 1;
      }

      for (const callId of expectedIds) {
        const existingToolMsg = matchedById.get(callId);
        if (existingToolMsg) {
          result.push(existingToolMsg);
        } else {
          result.push({
            role: 'tool',
            tool_call_id: callId,
            name: nameById.get(callId) ?? 'unknown_tool',
            content: MISSING_TOOL_RESULT_PAYLOAD,
          });
        }
      }

      for (const deferred of deferredNonTool) {
        result.push(deferred);
      }

      i = j;
      continue;
    }

    result.push(current);
    i += 1;
  }

  return result;
}
