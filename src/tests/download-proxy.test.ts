import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DOWNLOAD_PROXY_URL,
  DOWNLOAD_PROXY_PRESETS,
  downloadGithubFile,
  downloadReleaseAsset,
  isAutoDownloadProxyEnabled,
  resolveDownloadProxyUrl,
  setAutoDownloadProxyEnabled,
  testFastestDownloadProxy,
  getDownloadProxyUrl,
  isDownloadProxyEnabled,
  setDownloadProxyEnabled,
  setDownloadProxyUrl,
  toDownloadProxyUrl,
} from '@/lib/githubDownload';

describe('global download proxy', () => {
  beforeEach(() => {
    localStorage.clear();
    delete (window as unknown as { AndroidBridge?: unknown }).AndroidBridge;
  });

  afterEach(() => {
    delete (window as unknown as { AndroidBridge?: unknown }).AndroidBridge;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('defaults to disabled with wget.la as the fallback proxy', () => {
    expect(isDownloadProxyEnabled()).toBe(false);
    expect(isAutoDownloadProxyEnabled()).toBe(true);
    expect(getDownloadProxyUrl()).toBe(DEFAULT_DOWNLOAD_PROXY_URL);
  });

  it('persists the global toggle', () => {
    setDownloadProxyEnabled(true);
    expect(isDownloadProxyEnabled()).toBe(true);
    setDownloadProxyEnabled(false);
    expect(isDownloadProxyEnabled()).toBe(false);
  });

  it('supports prefix and template proxy URLs', () => {
    setDownloadProxyUrl('https://proxy.example/');
    expect(toDownloadProxyUrl('https://github.com/a/b')).toBe('https://proxy.example/https://github.com/a/b');

    setDownloadProxyUrl('https://proxy.example/?url={url_encoded}');
    expect(toDownloadProxyUrl('https://github.com/a/b')).toBe(
      'https://proxy.example/?url=https%3A%2F%2Fgithub.com%2Fa%2Fb'
    );
  });


  it('auto-tests candidates and uses the fastest cached proxy', async () => {
    setDownloadProxyEnabled(true);
    setAutoDownloadProxyEnabled(true);

    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input);
      const delay = url.includes('gh-proxy.com') ? 5 : url.includes('ghproxy.net') ? 20 : 40;
      await new Promise((resolve) => setTimeout(resolve, delay));
      return new Response(Uint8Array.of(0x50, 0x4b, 3, 4), {
        status: 206, headers: { 'Content-Type': 'application/vnd.android.package-archive' },
      });
    }));

    const { selected, results } = await testFastestDownloadProxy({ timeoutMs: 1000 });
    expect(results).toHaveLength(DOWNLOAD_PROXY_PRESETS.length);
    expect(selected.baseUrl).toBe('https://gh-proxy.com/');

    const resolved = await resolveDownloadProxyUrl('https://github.com/a/b/releases/download/v1/app.apk');
    expect(resolved).toBe('https://gh-proxy.com/https://github.com/a/b/releases/download/v1/app.apk');
  });


  it('falls back to direct download when every candidate fails', async () => {
    setDownloadProxyEnabled(true);
    setAutoDownloadProxyEnabled(true);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));

    const { selected } = await testFastestDownloadProxy({ timeoutMs: 50 });
    expect(selected.latencyMs).toBe(-1);

    const source = 'https://github.com/a/b/releases/download/v1/app.apk';
    await expect(resolveDownloadProxyUrl(source)).resolves.toBe(source);
  });

  it('uses the global proxy for GitHub downloads without leaking token', async () => {
    const downloadFileWithFallback = vi.fn();
    (window as Window & { AndroidBridge?: unknown }).AndroidBridge = { downloadFileWithFallback };
    setDownloadProxyEnabled(true);
    setAutoDownloadProxyEnabled(false);

    await downloadGithubFile('https://github.com/a/b/releases/download/v1/app.apk', 'app.apk', 'secret-token');

    expect(downloadFileWithFallback).toHaveBeenCalledWith(
      'https://wget.la/https://github.com/a/b/releases/download/v1/app.apk',
      'https://github.com/a/b/releases/download/v1/app.apk',
      'app.apk',
      ''
    );
  });

  it('keeps direct token downloads when the global proxy is disabled', async () => {
    const downloadFile = vi.fn();
    (window as unknown as { AndroidBridge?: { downloadFile: typeof downloadFile } }).AndroidBridge = { downloadFile };
    setDownloadProxyEnabled(false);
    setAutoDownloadProxyEnabled(false);

    await downloadGithubFile('https://raw.githubusercontent.com/a/b/main/app.apk', 'app.apk', 'secret-token');

    expect(downloadFile).toHaveBeenCalledWith(
      'https://raw.githubusercontent.com/a/b/main/app.apk',
      'app.apk',
      'secret-token'
    );
  });

  it('rejects HTML masquerading as a successful Release download and falls back to browser navigation', async () => {
    setDownloadProxyEnabled(true);
    setAutoDownloadProxyEnabled(false);
    const fetchMock = vi.fn().mockResolvedValue(new Response('<html>Proxy error</html>', {
      headers: { 'Content-Type': 'text/html' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const url = 'https://github.com/a/b/releases/download/v1/app.apk';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.href).toBe(url);
      expect(this.download).toBe('app.apk');
    });
    await downloadGithubFile(url, 'app.apk', 'private-token', { browserUrl: url });
    expect(fetchMock).toHaveBeenCalledWith('https://wget.la/' + url, expect.objectContaining({ credentials: 'omit' }));
    expect(click).toHaveBeenCalledOnce();
  });

  it('never proxies signed repository links or private release assets', async () => {
    const downloadFile = vi.fn();
    const downloadFileWithFallback = vi.fn();
    (window as Window & { AndroidBridge?: unknown }).AndroidBridge = { downloadFile, downloadFileWithFallback };
    setDownloadProxyEnabled(true);
    setAutoDownloadProxyEnabled(false);
    const signedUrl = 'https://raw.githubusercontent.com/a/b/main/file?token=temporary';
    await downloadGithubFile(signedUrl, 'file', 'secret');
    const privateUrl = 'https://api.github.com/repos/a/b/releases/assets/123';
    await downloadReleaseAsset({
      url: privateUrl, browser_download_url: 'https://github.com/a/b/releases/download/v1/app.apk', name: 'app.apk',
    }, 'secret', false);
    expect(downloadFileWithFallback).not.toHaveBeenCalled();
    expect(downloadFile.mock.calls).toEqual([[signedUrl, 'file', 'secret'], [privateUrl, 'app.apk', 'secret']]);
  });
});
