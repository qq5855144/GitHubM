import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_FILE_SIZE, formatFileSize, isImageAttachment, uploadIssueAttachment, validateAttachment } from '@/lib/issueAttachments';
import { getAssetIcon } from '@/lib/assetIcon';
import { createFileContent } from '@/services/github';

vi.mock('@/services/github', () => ({ createFileContent: vi.fn(), getToken: () => 'test-token', getRepo: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function fakeFile(name: string, size: number, type = ''): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe('issue attachment validation', () => {
  it('accepts a normal file', () => {
    expect(validateAttachment(fakeFile('a.png', 1024, 'image/png'))).toBeNull();
  });

  it('rejects empty file', () => {
    expect(validateAttachment(fakeFile('empty.txt', 0, 'text/plain'))).toContain('为空');
  });

  it('rejects file larger than limit and mentions the limit', () => {
    const message = validateAttachment(fakeFile('big.zip', MAX_FILE_SIZE + 1));
    expect(message).toBeTruthy();
    expect(message).toContain(formatFileSize(MAX_FILE_SIZE));
  });

  it('keeps the 8MB allowance (GitHub verified threshold)', () => {
    expect(MAX_FILE_SIZE).toBe(8 * 1024 * 1024);
  });
});

describe('image detection fallback', () => {
  it('trusts mime type', () => {
    expect(isImageAttachment(fakeFile('noext', 10, 'image/png'))).toBe(true);
  });

  it('falls back to extension when mime is missing', () => {
    expect(isImageAttachment(fakeFile('shot.PNG', 10))).toBe(true);
    expect(isImageAttachment(fakeFile('report.pdf', 10))).toBe(false);
  });
});

describe('Issue comment attachment storage', () => {
  const file = fakeFile('图[片].png', 10);
  const upload = {
    owner: 'octocat', repo: 'hello-world', issueNumber: 42, file,
    target: { hosted: true, canWrite: false, branch: 'main' },
    token: 'test-token', signal: new AbortController().signal,
  };
  const path = '/v1/issue-attachments/c444d649-184b-46af-ad54-cbcff66e68a4/file.png';

  it('uploads an image for a contributor without repository write permission', async () => {
    const send = vi.fn(async () => Response.json({ path }, { status: 201 }));
    vi.stubGlobal('fetch', send);
    await expect(uploadIssueAttachment(upload)).resolves.toBe(
      '![图\\[片\\].png](https://githubm-stats-pages.pages.dev' + path + ')',
    );
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      pathname: '/v1/issue-attachments',
      searchParams: expect.any(URLSearchParams),
    }), expect.objectContaining({ method: 'POST', body: file, credentials: 'omit' }));
    expect(createFileContent).not.toHaveBeenCalled();
  });

  it('keeps private contributor files out of public storage', async () => {
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    await expect(uploadIssueAttachment({
      ...upload, target: { ...upload.target, hosted: false },
    })).rejects.toThrow('上传私有仓库附件需要仓库写入权限');
    expect(send).not.toHaveBeenCalled();
    expect(createFileContent).not.toHaveBeenCalled();
  });

  it('leaves existing repository uploads available when the Worker is not deployed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'not_found' }, { status: 404 })));
    await expect(uploadIssueAttachment({
      ...upload, target: { ...upload.target, canWrite: true },
    })).resolves.toContain('https://raw.githubusercontent.com/octocat/hello-world/main/githubm-assets/issues/');
    expect(createFileContent).toHaveBeenCalledOnce();
  });
});

describe('asset icon mapping', () => {
  it('maps distribution formats to dedicated icons', () => {
    expect(getAssetIcon('app-release.apk').label).toBe('Android 安装包');
    expect(getAssetIcon('app-release.aab').label).toBe('Android App Bundle');
    expect(getAssetIcon('GitHubM_1.0.0_x64.dmg').label).toBe('macOS 安装包');
    expect(getAssetIcon('GitHubM-setup.exe').label).toBe('Windows 安装包');
    expect(getAssetIcon('githubm.deb').label).toBe('Linux 安装包');
    expect(getAssetIcon('githubm.AppImage').label).toBe('AppImage');
  });

  it('handles compound extensions', () => {
    expect(getAssetIcon('source.tar.gz').label).toBe('压缩包');
    expect(getAssetIcon('build.zip').label).toBe('压缩包');
  });

  it('detects checksum and signature files', () => {
    expect(getAssetIcon('checksums.sha256').label).toBe('校验文件');
    expect(getAssetIcon('app.apk.asc').label).toBe('签名文件');
  });

  it('falls back gracefully for unknown files', () => {
    expect(getAssetIcon('weird.unknownext').label).toBe('文件');
  });
});
