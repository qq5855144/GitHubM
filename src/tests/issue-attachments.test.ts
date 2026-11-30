import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AttachmentPolicyDenied, getGitHubAttachmentUrl, getIssueAttachmentRepository, getIssueAttachmentTarget,
  uploadIssueAttachment, uploadIssueAttachmentToRepository, validateAttachment,
} from '@/lib/issueAttachments';
import { getAssetIcon } from '@/lib/assetIcon';
import { createFileContent, getRepo } from '@/services/github';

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

  it('uses GitHub limits and recognizes media by filename', () => {
    const mib = 1024 * 1024;
    expect(validateAttachment(fakeFile('big.png', 10 * mib + 1, 'application/octet-stream'))).toContain('10 MB');
    expect(validateAttachment(fakeFile('big.zip', 25 * mib + 1))).toContain('25 MB');
    expect(validateAttachment(fakeFile('clip.MP4', 12 * mib))).toBeNull();
  });
});

describe('GitHub attachment upload', () => {
  const url = 'https://github.com/user-attachments/assets/c444d649-184b-46af-ad54-cbcff66e68a4';
  const storage = 'https://github-uploads.s3.amazonaws.com/';
  const confirm = '/mobile/upload/assets/7';
  const upload = {
    file: fakeFile('图[片].png', 10),
    target: { subject_id: 'I_example' },
    token: 'test-token', signal: new AbortController().signal,
  };
  const policy = { upload_url: storage, form: { key: 'test', policy: 'signed', file: 'ignored' },
    header: { Authorization: 'must not leak', 'x-amz-test': 'value' },
    asset: { name: 'photo.png', href: url }, asset_upload_url: confirm };

  it('uses the issue node ID, or the numeric repository ID for a new issue', async () => {
    vi.mocked(getRepo).mockResolvedValueOnce({ id: 42 } as Awaited<ReturnType<typeof getRepo>>);
    await expect(getIssueAttachmentTarget('octocat', 'demo', 'I_example')).resolves.toEqual({ subject_id: 'I_example' });
    expect(getRepo).not.toHaveBeenCalled();
    await expect(getIssueAttachmentTarget('octocat', 'demo')).resolves.toEqual({ repository_id: 42 });
  });

  it('uploads to signed storage and keeps the user token on api.github.com', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(policy))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ href: url }));
    vi.stubGlobal('fetch', send);
    await expect(uploadIssueAttachment(upload)).resolves.toBe('![图\\[片\\].png](' + url + ')');
    const [policyCall, storageCall, confirmCall] = send.mock.calls;
    expect(policyCall[0]).toBe('https://api.github.com/mobile/upload/policy');
    expect(JSON.parse(String(policyCall[1]?.body))).toEqual({
      subject_id: 'I_example', name: '图[片].png', size: 10, content_type: 'image/png',
    });
    expect(String(storageCall[0])).toBe(storage);
    const form = storageCall[1]?.body as FormData;
    expect(form.getAll('file')).toHaveLength(1);
    expect((form.get('file') as File).type).toBe('image/png');
    expect(new Headers(storageCall[1]?.headers).has('Authorization')).toBe(false);
    expect(new Headers(storageCall[1]?.headers).get('x-amz-test')).toBe('value');
    expect(String(confirmCall[0])).toBe('https://api.github.com' + confirm);
    expect(new Headers(confirmCall[1]?.headers).get('Authorization')).toBe('Bearer test-token');
  });

  it('inserts a bare URL for video already confirmed by the upload response', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(policy))
      .mockResolvedValueOnce(Response.json({ href: url }));
    vi.stubGlobal('fetch', send);
    await expect(uploadIssueAttachment({ ...upload, file: fakeFile('clip.webm', 10) })).resolves.toBe(url);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('rejects a different confirmation host before sending the file', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      ...policy, asset_upload_url: 'https://api.github.com.example.org/confirm',
    }));
    vi.stubGlobal('fetch', send);
    await expect(uploadIssueAttachment(upload)).rejects.toThrow('无效的附件上传地址');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps an actionable fallback when GitHub rejects the authorization', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal('fetch', send);
    await expect(uploadIssueAttachment(upload)).rejects.toThrow('请使用 GitHub 网页上传');
    await expect(Promise.reject(new AttachmentPolicyDenied(404))).rejects.toThrow('HTTP 404');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('recognizes native links without trusting arbitrary hosts', () => {
    expect(getGitHubAttachmentUrl(url)).toBe(url);
    expect(getGitHubAttachmentUrl('https://github.com.evil.example' + new URL(url).pathname)).toBeNull();
  });
});

describe('repository attachment fallback', () => {
  const target = { owner: 'octocat', repo: 'demo', branch: 'main' };
  const file = fakeFile('clip.mp4', 2, 'video/mp4');
  const options = { file, target, token: 'test-token', signal: new AbortController().signal };

  it('offers repository upload only to repository writers', async () => {
    const data = { default_branch: 'main', permissions: { push: false } } as Awaited<ReturnType<typeof getRepo>>;
    vi.mocked(getRepo).mockResolvedValueOnce(data).mockResolvedValueOnce({
      ...data, permissions: { push: true, pull: true, admin: false },
    });
    await expect(getIssueAttachmentRepository('octocat', 'demo')).resolves.toBeNull();
    await expect(getIssueAttachmentRepository('octocat', 'demo')).resolves.toEqual(target);
  });

  it('uploads through repository Contents with a link compatible with inline video', async () => {
    await expect(uploadIssueAttachmentToRepository(options)).resolves.toMatch(
      /^\[clip\.mp4\]\(https:\/\/raw\.githubusercontent\.com\/octocat\/demo\/main\/githubm-assets\/issues\/.+-clip\.mp4\)$/,
    );
    expect(createFileContent).toHaveBeenCalledWith('octocat', 'demo', expect.stringMatching(/\/issues\/.+-clip\.mp4$/),
      expect.objectContaining({ content: 'AAA=', branch: 'main' }));
  });

  it('reports branch protection and skips oversized files', async () => {
    await expect(uploadIssueAttachmentToRepository({
      ...options, file: fakeFile('clip.mp4', 8 * 1024 * 1024 + 1),
    })).rejects.toThrow('8 MB');
    expect(createFileContent).not.toHaveBeenCalled();
    vi.mocked(createFileContent).mockRejectedValueOnce(Object.assign(new Error('update blocked'), { status: 409 }));
    await expect(uploadIssueAttachmentToRepository(options)).rejects.toThrow('HTTP 409');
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
