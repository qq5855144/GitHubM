// 手动上传本地文件到 GitHub Release。
// uploads.github.com 不支持 CORS，浏览器无法直传；Android 端通过 WebView bridge 分块接收文件字节后由原生上传。

export interface ReleaseUploadBridge {
  startReleaseUpload: (fileName: string, mimeType: string) => string;
  appendReleaseUpload: (id: string, base64Chunk: string) => string;
  finishReleaseUpload: (id: string, uploadUrl: string, token: string) => void;
  cancelReleaseUpload: (id: string) => void;
}

export interface ReleaseUploadResultDetail {
  success: boolean;
  message: string;
  assetName: string;
  browserDownloadUrl?: string;
}

export const RELEASE_UPLOAD_RESULT_EVENT = 'releaseUploadResult';

/** 原生端单块 Base64 上限 350000 字符，256KB 原始数据编码后约 349528 字符。 */
export const RELEASE_UPLOAD_CHUNK_BYTES = 256 * 1024;

export function getReleaseUploadBridge(): ReleaseUploadBridge | null {
  const bridge = (window as unknown as { AndroidBridge?: Partial<ReleaseUploadBridge> }).AndroidBridge;
  if (!bridge) return null;
  const { startReleaseUpload, appendReleaseUpload, finishReleaseUpload, cancelReleaseUpload } = bridge;
  if (
    typeof startReleaseUpload !== 'function'
    || typeof appendReleaseUpload !== 'function'
    || typeof finishReleaseUpload !== 'function'
    || typeof cancelReleaseUpload !== 'function'
  ) {
    return null;
  }
  return { startReleaseUpload, appendReleaseUpload, finishReleaseUpload, cancelReleaseUpload };
}

export function buildReleaseAssetUploadUrl(
  owner: string,
  repo: string,
  releaseId: number | string,
  assetName: string,
): string {
  return `https://uploads.github.com/repos/${owner}/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(assetName)}`;
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(blob);
  });
}

export async function uploadLocalFileToRelease(params: {
  bridge: ReleaseUploadBridge;
  file: File;
  uploadUrl: string;
  token: string;
  onProgress?: (ratio: number) => void;
}): Promise<void> {
  const { bridge, file, uploadUrl, token, onProgress } = params;
  if (file.size <= 0) throw new Error('文件内容为空');
  const mimeType = file.type || 'application/octet-stream';
  const id = bridge.startReleaseUpload(file.name, mimeType);
  if (!id || id.startsWith('error:')) {
    throw new Error((id.startsWith('error:') ? id.slice('error:'.length) : '') || '无法创建上传任务');
  }
  try {
    let offset = 0;
    while (offset < file.size) {
      const chunk = file.slice(offset, offset + RELEASE_UPLOAD_CHUNK_BYTES);
      const base64 = await readBlobAsBase64(chunk);
      const error = bridge.appendReleaseUpload(id, base64);
      if (error) throw new Error(error);
      offset += chunk.size;
      onProgress?.(Math.min(1, offset / file.size));
    }
    bridge.finishReleaseUpload(id, uploadUrl, token);
  } catch (error) {
    bridge.cancelReleaseUpload(id);
    throw error;
  }
}
