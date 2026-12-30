import { fireEvent, render } from '@testing-library/react-native';
import { MessageActionModal } from '@/components/chat/MessageActionModal';
import {
  redactOutboundSecrets,
  sanitizeOutboundMessages,
} from '@/services/ai/outboundSanitizer';
import { repairToolCallSequence } from '@/services/ai/toolSequenceRepair';
import {
  createPastedTextAttachment,
  LONG_PASTE_CHAR_THRESHOLD,
  shouldCollapseLongPaste,
} from '@/services/multimodal/pastedTextAttachment';
import type { AdapterMessage } from '@/services/providers/openAICompatibleAdapter';
import type { ChatMessage } from '@/types/chat';

jest.mock('@/hooks/useColorTheme', () => ({
  useColorTheme: () => ({
    colors: {
      overlay: 'rgba(0,0,0,0.45)',
      card: '#FFFFFF',
      cardBorder: '#E5E5E5',
      text: '#111111',
      textSecondary: '#666666',
      controlBg: '#F4F4F5',
      danger: '#DC2626',
    },
  }),
}));

describe('Agent stability trio & MessageActionModal', () => {
  describe('outboundSanitizer', () => {
    it('redacts sk-, jv-live-, AIza, ghp_, Bearer and JWT in copies without mutating originals', () => {
      const fakeSk = 'sk-proj1234567890abcdef';
      const fakeJv = 'jv-live-abc1234567890';
      const fakeAiza = 'AIzaSyD-1234567890abcdefghijk';
      const fakeGhp = 'ghp_1234567890abcdefghij1234567890ab';
      const fakeBearer = 'Bearer secret_token_xyz_123';
      const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456';

      const rawText = [
        fakeSk,
        fakeJv,
        fakeAiza,
        fakeGhp,
        fakeBearer,
        fakeJwt,
      ].join(' | ');

      const original: AdapterMessage[] = [
        { role: 'user', content: rawText },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: {
                name: 'run_command',
                arguments: JSON.stringify({ cmd: `curl -H "${fakeBearer}"` }),
              },
            },
          ],
        },
      ];

      const sanitized = sanitizeOutboundMessages(original);
      expect(sanitized).not.toBe(original);
      const outUser = String(sanitized[0]?.content ?? '');
      expect(outUser).not.toContain(fakeSk);
      expect(outUser).not.toContain(fakeJv);
      expect(outUser).not.toContain(fakeAiza);
      expect(outUser).not.toContain(fakeGhp);
      expect(outUser).not.toContain('secret_token_xyz_123');
      expect(outUser).not.toContain('signature123456');

      const outArgs = sanitized[1]?.tool_calls?.[0]?.function.arguments ?? '';
      expect(outArgs).not.toContain('secret_token_xyz_123');

      // 原始对象保持不变
      expect(original[0]?.content).toBe(rawText);
      expect(original[1]?.tool_calls?.[0]?.function.arguments).toContain(
        'secret_token_xyz_123',
      );
      expect(redactOutboundSecrets('normal text')).toBe('normal text');
    });
  });

  describe('toolSequenceRepair', () => {
    it('drops orphan tool messages, moves interrupted user message after tool results, and synthesizes missing tool receipts', () => {
      const broken: AdapterMessage[] = [
        { role: 'tool', tool_call_id: 'orphan_0', name: 'x', content: 'orphan' },
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call_a',
              type: 'function',
              function: { name: 'read_file', arguments: '{}' },
            },
            {
              id: 'call_b',
              type: 'function',
              function: { name: 'list_files', arguments: '{}' },
            },
          ],
        },
        {
          role: 'user',
          content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } }],
        },
        { role: 'tool', tool_call_id: 'call_a', name: 'read_file', content: 'ok' },
      ];

      const repaired = repairToolCallSequence(broken);
      expect(repaired.map((m) => m.role)).toEqual([
        'user',
        'assistant',
        'tool',
        'tool',
        'user',
      ]);
      expect(repaired[2]?.tool_call_id).toBe('call_a');
      expect(repaired[2]?.content).toBe('ok');
      expect(repaired[3]?.tool_call_id).toBe('call_b');
      expect(repaired[3]?.content).toContain('tool_result_missing');
    });
  });

  describe('pastedTextAttachment', () => {
    it('detects >4000 chars and creates a text attachment capsule', async () => {
      expect(shouldCollapseLongPaste('', 'a'.repeat(LONG_PASTE_CHAR_THRESHOLD))).toBe(false);
      const longText = 'x'.repeat(LONG_PASTE_CHAR_THRESHOLD + 1);
      expect(shouldCollapseLongPaste('', longText)).toBe(true);

      const att = await createPastedTextAttachment(longText);
      expect(att.kind).toBe('document');
      expect(att.mimeType).toBe('text/plain');
      expect(att.extractedText).toBe(longText);
      expect(att.name).toContain('4001');
    });
  });

  describe('MessageActionModal', () => {
    it('renders close button and triggers onClose on close button and overlay press', async () => {
      const onClose = jest.fn();
      const onCopy = jest.fn();
      const onRegenerate = jest.fn();
      const onDelete = jest.fn();
      const msg: ChatMessage = {
        id: 'm1',
        conversationId: 'c1',
        role: 'assistant',
        content: 'hello',
        status: 'done',
        isMock: false,
        errorCode: null,
        createdAt: 1,
        updatedAt: 1,
      };

      const { getByTestId } = await render(
        <MessageActionModal
          message={msg}
          onClose={onClose}
          onCopy={onCopy}
          onDelete={onDelete}
          onRegenerate={onRegenerate}
          visible
        />,
      );

      fireEvent.press(getByTestId('message-action-close'));
      expect(onClose).toHaveBeenCalledTimes(1);

      fireEvent.press(getByTestId('message-action-overlay'));
      expect(onClose).toHaveBeenCalledTimes(2);

      fireEvent.press(getByTestId('message-action-copy'));
      expect(onCopy).toHaveBeenCalledWith(msg);
    });
  });
});
