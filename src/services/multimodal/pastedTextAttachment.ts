import * as FileSystem from 'expo-file-system';
import type { ChatAttachment } from '@/services/multimodal/types';
import { createId } from '@/utils/id';

export const LONG_PASTE_CHAR_THRESHOLD = 4000;

export function shouldCollapseLongPaste(
  _prevText: string,
  nextText: string,
): boolean {
  return nextText.length > LONG_PASTE_CHAR_THRESHOLD;
}

function getUtf8ByteLength(text: string): number {
  try {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(text).length;
    }
  } catch {
    // ignore
  }
  return text.length * 2;
}

/**
 * 将超过 4000 字符的粘贴文本原子化折叠为本地临时文本附件胶囊。
 */
export async function createPastedTextAttachment(
  text: string,
): Promise<ChatAttachment> {
  const id = createId('att');
  const fileName = `粘贴文本 (${text.length} 字符).txt`;
  const sizeBytes = getUtf8ByteLength(text);
  let uri = `memory://pasted-${id}.txt`;

  try {
    const cacheDir = (FileSystem as { cacheDirectory?: string | null })
      .cacheDirectory;
    if (cacheDir) {
      const targetUri = `${cacheDir}pasted-${id}.txt`;
      await FileSystem.writeAsStringAsync(targetUri, text);
      uri = targetUri;
    }
  } catch {
    // 无原生文件系统或写入失败时降级为内存 URI，保留 extractedText 供发送使用
  }

  return {
    id,
    kind: 'document',
    localUri: uri,
    name: fileName,
    mimeType: 'text/plain',
    sizeBytes,
    extractedText: text,
  };
}
