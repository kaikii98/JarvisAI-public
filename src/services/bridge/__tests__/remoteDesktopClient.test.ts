import {
  approveDesktopCodexTurn,
  checkDesktopNodeHealth,
  interruptDesktopCodexTurn,
  searchDesktopFiles,
} from '@/services/bridge/remoteDesktopClient';

describe('remoteDesktopClient', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('probes desktop health and searches files via /v1/files/search', async () => {
    const mockFetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok', device_name: 'MacBook', platform: 'darwin' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          query: 'report',
          kind: 'all',
          count: 1,
          elapsed_ms: 5,
          hits: [
            {
              path: '/Users/me/Documents/report.md',
              name: 'report.md',
              source: '文档',
              ext: '.md',
              size_bytes: 120,
              mtime_str: '2026-12-27 10:00',
              snippet: 'weekly report',
              match_via: 'filename',
            },
          ],
        }),
      });
    global.fetch = mockFetch as unknown as typeof fetch;

    const health = await checkDesktopNodeHealth('http://192.168.1.10:39200/', 'tok-123');
    expect(health.device_name).toBe('MacBook');
    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      'http://192.168.1.10:39200/api/v1/health',
      expect.objectContaining({ method: 'GET' }),
    );

    const files = await searchDesktopFiles('http://192.168.1.10:39200', 'tok-123', {
      q: 'report',
      source: '文档',
    });
    expect(files.hits).toHaveLength(1);
    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      'http://192.168.1.10:39200/v1/files/search',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('approves and interrupts codex turns', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = mockFetch as unknown as typeof fetch;

    await approveDesktopCodexTurn('http://192.168.1.10:39200', 'tok-123', 'run_1', 'ap_1', 'accept');
    await interruptDesktopCodexTurn('http://192.168.1.10:39200', 'tok-123', 'run_1');

    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      'http://192.168.1.10:39200/v1/codex/turns/run_1/approve',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      'http://192.168.1.10:39200/v1/codex/turns/run_1/interrupt',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
