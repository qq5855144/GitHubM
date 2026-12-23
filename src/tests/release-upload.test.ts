import { describe, expect, it, vi } from 'vitest';
import {
  RELEASE_UPLOAD_CHUNK_BYTES,
  buildReleaseAssetUploadUrl,
  uploadLocalFileToRelease,
  type ReleaseUploadBridge,
} from '@/lib/releaseUpload';

function makeBridge(overrides: Partial<ReleaseUploadBridge> = {}) {
  const appended: string[] = [];
  const finish = vi.fn();
  const cancel = vi.fn();
  const bridge: ReleaseUploadBridge = {
    startReleaseUpload: vi.fn(() => 'upload-1'),
    appendReleaseUpload: vi.fn((id: string, chunk: string) => {
      appended.push(`${id}:${chunk.length}`);
      return '';
    }),
    finishReleaseUpload: finish,
    cancelReleaseUpload: cancel,
    ...overrides,
  };
  return { bridge, appended, finish, cancel };
}

describe('手动上传产物到 Release', () => {
  it('按块传输文件并在完成后交原生上传', async () => {
    const { bridge, appended, finish } = makeBridge();
    const bytes = new Uint8Array(RELEASE_UPLOAD_CHUNK_BYTES + 10).fill(65);
    const file = new File([bytes], 'github-manager.apk', { type: 'application/vnd.android.package-archive' });
    const progress: number[] = [];
    await uploadLocalFileToRelease({
      bridge,
      file,
      token: 'token-1',
      uploadUrl: buildReleaseAssetUploadUrl('owner', 'repo', 7, 'github-manager.apk'),
      onProgress: (ratio) => progress.push(ratio),
    });
    expect(appended).toHaveLength(2);
    expect(finish).toHaveBeenCalledWith(
      'upload-1',
      'https://uploads.github.com/repos/owner/repo/releases/7/assets?name=github-manager.apk',
      'token-1',
    );
    expect(progress[progress.length - 1]).toBe(1);
  });

  it('写入分块失败时取消上传且不发起提交', async () => {
    const { bridge, finish, cancel } = makeBridge({
      appendReleaseUpload: () => '写入上传文件失败',
    });
    const file = new File([new Uint8Array([1, 2, 3])], 'demo.bin');
    await expect(
      uploadLocalFileToRelease({ bridge, file, token: 't', uploadUrl: 'https://uploads.github.com/x' }),
    ).rejects.toThrow('写入上传文件失败');
    expect(cancel).toHaveBeenCalledWith('upload-1');
    expect(finish).not.toHaveBeenCalled();
  });

  it('空文件不会发起上传', async () => {
    const { bridge, cancel } = makeBridge();
    const file = new File([], 'empty.bin');
    await expect(
      uploadLocalFileToRelease({ bridge, file, token: 't', uploadUrl: 'https://uploads.github.com/x' }),
    ).rejects.toThrow('文件内容为空');
    expect(cancel).not.toHaveBeenCalled();
  });
});
