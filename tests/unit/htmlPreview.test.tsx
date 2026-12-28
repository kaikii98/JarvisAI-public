import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HtmlPreviewModal } from '@/components/chat/HtmlPreviewModal';
import { HtmlPreviewCard } from '@/components/viz/JarvisUiSandboxCard';
import {
  extractHtmlPreviewTargets,
  isSafeWorkspaceHtmlPath,
} from '@/services/sandbox/htmlPreview';
import * as bridge from '@/services/sandbox/sandboxBridge';

jest.mock('react-native-webview', () => {
  const { View: V } = require('react-native');
  return { WebView: (p: Record<string, unknown>) => <V {...p} /> };
});
jest.mock('@/services/sandbox/sandboxBridge', () => ({ execCommand: jest.fn() }));

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={METRICS}>{ui}</SafeAreaProvider>);
const exec = bridge.execCommand as jest.Mock;
const ok = (stdout: string, exitCode = 0) => ({ status: 'ok', exitCode, stdout, stderr: '' });

describe('HTML 预览', () => {
  afterEach(() => {
    cleanup();
    exec.mockReset();
  });

  it('识别 workspace 路径与 html 代码块，并拒绝越界路径', () => {
    const t = extractHtmlPreviewTargets(
      '见 /workspace/demo/index.html 与 /workspace/../etc/a.html\n```html\n<!doctype html><p>x</p>\n```',
    );
    expect(t.map((x) => x.kind)).toEqual(['path', 'inline']);
    expect(isSafeWorkspaceHtmlPath('/workspace/a/../b.html')).toBe(false);
    expect(isSafeWorkspaceHtmlPath('/workspace/a.txt')).toBe(false);
    expect(isSafeWorkspaceHtmlPath("/workspace/a';rm.html")).toBe(false);
  });

  it('弹窗支持预览/源码切换与关闭', async () => {
    const onClose = jest.fn();
    await wrap(<HtmlPreviewModal html="<h1>hi</h1>" onClose={onClose} title="a.html" visible />);
    expect(screen.getByTestId('html-preview-webview')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('html-preview-toggle'));
    expect(screen.getByTestId('html-preview-source')).toBeTruthy();
    expect(screen.queryByTestId('html-preview-webview')).toBeNull();
    await fireEvent.press(screen.getByTestId('html-preview-toggle'));
    expect(screen.getByTestId('html-preview-webview')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('html-preview-close'));
    expect(onClose).toHaveBeenCalled();
  });

  it('内联卡片点击预览直接打开弹窗', async () => {
    await wrap(<HtmlPreviewCard target={{ kind: 'inline', html: '<p>x</p>', label: 'HTML 网页' }} />);
    expect(screen.queryByTestId('html-preview-modal')).toBeNull();
    await fireEvent.press(screen.getByTestId('html-preview-open'));
    await waitFor(() => expect(screen.getByTestId('html-preview-modal')).toBeTruthy());
    expect(screen.getByTestId('html-preview-modal')).toBeTruthy();
    expect(exec).not.toHaveBeenCalled();
  });

  it('路径卡片读取文件后打开弹窗', async () => {
    exec.mockResolvedValue(ok('<h1>ok</h1>'));
    await wrap(<HtmlPreviewCard target={{ kind: 'path', path: '/workspace/a.html', label: 'a.html' }} />);
    await fireEvent.press(screen.getByTestId('html-preview-open'));
    await waitFor(() => expect(screen.getByTestId('html-preview-modal')).toBeTruthy());
  });

  it.each([
    [44, '文件不存在'],
    [45, '超过 512KB'],
  ])('退出码 %s 给出内联错误', async (code, text) => {
    exec.mockResolvedValue(ok('', code as number));
    await wrap(<HtmlPreviewCard target={{ kind: 'path', path: '/workspace/a.html', label: 'a.html' }} />);
    await fireEvent.press(screen.getByTestId('html-preview-open'));
    await waitFor(() => expect(screen.getByTestId('html-preview-error')).toBeTruthy());
    expect(screen.getByTestId('html-preview-error').props.children).toContain(text);
    expect(screen.queryByTestId('html-preview-modal')).toBeNull();
  });
});
