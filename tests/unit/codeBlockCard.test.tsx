import { describe, expect, it, jest, afterEach } from '@jest/globals';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CodeBlockCard } from '@/components/chat/CodeBlockCard';
import { HTML_PREVIEW_ACCENT } from '@/components/chat/HtmlPreviewModal';
import { MarkdownText } from '@/components/chat/MarkdownText';
import * as clipboardUtil from '@/utils/clipboard';

jest.mock('react-native-webview', () => {
  const { View: V } = require('react-native');
  return { WebView: (p: Record<string, unknown>) => <V {...p} /> };
});

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={METRICS}>{ui}</SafeAreaProvider>);

function makeLines(n: number): string {
  return Array.from({ length: n }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n');
}

describe('CodeBlockCard & MarkdownText auto-collapse', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('collapses sandbox code by default even when fewer than 8 lines', async () => {
    const shortCode = 'echo "hello"\necho "world"';
    await render(<CodeBlockCard code={shortCode} fileName="run.sh" isSandbox language="bash" />);

    expect(screen.getByTestId('code-block-card-label').props.children).toBe('run.sh');
    expect(screen.getByTestId('code-block-card-lines').props.children).toEqual([2, ' 行']);
    expect(screen.queryByTestId('code-block-card-body')).toBeNull();
    expect(screen.queryByText('echo "hello"')).toBeNull();
  });

  it('keeps <= 8 lines expanded by default for normal code blocks', async () => {
    const eightLines = makeLines(8);
    await render(<CodeBlockCard code={eightLines} language="ts" testID="short-card" />);
    expect(screen.getByTestId('short-card-body')).toBeTruthy();
  });

  it('collapses > 8 lines by default for normal code blocks', async () => {
    const nineLines = makeLines(9);
    await render(<CodeBlockCard code={nineLines} language="ts" testID="long-card" />);
    expect(screen.queryByTestId('long-card-body')).toBeNull();
    expect(screen.getByTestId('long-card-lines').props.children).toEqual([9, ' 行']);
  });

  it('toggles expand and collapse on button press', async () => {
    const nineLines = makeLines(9);
    await render(<CodeBlockCard code={nineLines} language="python" />);

    expect(screen.queryByTestId('code-block-card-body')).toBeNull();
    await fireEvent.press(screen.getByTestId('code-block-card-toggle'));
    expect(screen.getByTestId('code-block-card-body')).toBeTruthy();
    expect(screen.getByText('收起')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('code-block-card-toggle'));
    expect(screen.queryByTestId('code-block-card-body')).toBeNull();
    expect(screen.getByText('展开')).toBeTruthy();
  });

  it('triggers copy callback on button press', async () => {
    const onCopy = jest.fn();
    const code = 'print("ok")';
    await render(<CodeBlockCard code={code} language="python" onCopy={onCopy} />);

    await fireEvent.press(screen.getByTestId('code-block-card-copy'));
    expect(onCopy).toHaveBeenCalledWith(code);
  });

  it('falls back to copyToClipboard when onCopy is not provided', async () => {
    const code = 'print("ok")';
    const spy = jest.spyOn(clipboardUtil, 'copyToClipboard').mockResolvedValue(true);
    await render(<CodeBlockCard code={code} language="python" />);
    await fireEvent.press(screen.getByTestId('code-block-card-copy'));
    expect(spy).toHaveBeenCalledWith(code);
  });

  it('renders #0F766E preview button for HTML blocks and opens HtmlPreviewModal', async () => {
    const html = Array.from({ length: 10 }, (_, i) => `<p>line ${i}</p>`).join('\n');
    await wrap(<CodeBlockCard code={html} fileName="index.html" language="html" />);

    const previewBtn = screen.getByTestId('code-block-card-preview');
    expect(previewBtn).toBeTruthy();
    // Ensure accent color #0F766E is applied
    const flatStyle = JSON.stringify(previewBtn.props.style);
    expect(flatStyle).toContain(HTML_PREVIEW_ACCENT);

    expect(screen.queryByTestId('html-preview-modal')).toBeNull();
    await fireEvent.press(previewBtn);
    await waitFor(() => expect(screen.getByTestId('html-preview-modal')).toBeTruthy());
  });

  it('propagates isSandbox in MarkdownText to collapse short blocks', async () => {
    await render(
      <MarkdownText
        content={'```bash\nls -la\n```'}
        isSandbox
      />,
    );
    expect(screen.getByTestId('code-block-card-label').props.children).toBe('bash');
    expect(screen.queryByTestId('code-block-card-body')).toBeNull();
  });
});
