import type { GitHubContent } from '@/types/types';

export type PreviewMediaKind = 'image' | 'video' | 'audio' | 'pdf';

const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', svgz: 'image/svg+xml', avif: 'image/avif',
  bmp: 'image/bmp', ico: 'image/x-icon', apng: 'image/apng', jfif: 'image/jpeg',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg',
  mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', oga: 'audio/ogg',
  ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
  pdf: 'application/pdf',
};
const BINARY_TYPES = new Set([
  'zip', 'rar', '7z', 'tar', 'gz', 'xz', 'zst', 'bz2', 'apk', 'aab', 'jar',
  'exe', 'dll', 'so', 'dmg', 'wasm', 'bin', 'doc', 'docx', 'xls', 'xlsx',
  'ppt', 'pptx', 'woff', 'woff2', 'ttf', 'otf', 'sqlite', 'db', 'psd',
]);
const extension = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

export function getPreviewMedia(name: string): { kind: PreviewMediaKind; mime: string } | null {
  const ext = extension(name);
  if (!Object.prototype.hasOwnProperty.call(MEDIA_TYPES, ext)) return null;
  const mime = MEDIA_TYPES[ext];
  return { kind: mime === 'application/pdf' ? 'pdf' : mime.split('/')[0] as PreviewMediaKind, mime };
}

export const isKnownBinaryFile = (name: string) => BINARY_TYPES.has(extension(name));

export const MAX_TEXT_PREVIEW_BYTES = 4 * 1024 * 1024;
export const MAX_EDITABLE_FILE_BYTES = 1024 * 1024;
export const MAX_MEDIA_PREVIEW_BYTES = 64 * 1024 * 1024;
export const MAX_PDF_PREVIEW_BYTES = 24 * 1024 * 1024;

export class FilePreviewTooLargeError extends Error {}

export function getRawMediaUrl(input: string | null | undefined): string | undefined {
  if (!input) return undefined;
  try {
    const url = new URL(input);
    if (url.username || url.password) return undefined;
    if (url.origin === 'https://raw.githubusercontent.com' || url.origin === 'https://media.githubusercontent.com') {
      return url.href;
    }
  } catch { /* Invalid download URL. */ }
  return undefined;
}

async function readBoundedBlob(response: Response, maxBytes: number): Promise<Blob> {
  if (Number(response.headers.get('Content-Length')) > maxBytes) {
    await response.body?.cancel();
    throw new FilePreviewTooLargeError();
  }
  if (!response.body) {
    const blob = await response.blob();
    if (blob.size > maxBytes) throw new FilePreviewTooLargeError();
    return blob;
  }

  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new FilePreviewTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks, { type: response.headers.get('Content-Type') || '' });
}

export async function readRepoPreviewBlob(
  file: Pick<GitHubContent, 'size' | 'encoding' | 'content'>,
  fetchRaw: () => Promise<Response>,
  maxBytes: number,
  mime?: string,
): Promise<Blob> {
  if (file.size > maxBytes) throw new FilePreviewTooLargeError();
  if (file.encoding === 'base64' && (file.content || file.size === 0)) {
    let bytes: Uint8Array<ArrayBuffer> | undefined;
    try {
      bytes = Uint8Array.from(atob((file.content ?? '').replace(/\s/g, '')), char => char.charCodeAt(0));
    } catch { /* Retry using the raw endpoint if the inline data is malformed. */ }
    if (bytes) {
      if (bytes.byteLength > maxBytes) throw new FilePreviewTooLargeError();
      if (bytes.byteLength === file.size) return new Blob([bytes], { type: mime });
    }
  }
  const blob = await readBoundedBlob(await fetchRaw(), maxBytes);
  return mime ? blob.slice(0, blob.size, mime) : blob;
}

export interface DecodedPreviewText {
  text: string;
  encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030';
  bom: boolean;
}

export function decodePreviewText(buffer: ArrayBuffer): DecodedPreviewText | null {
  const bytes = new Uint8Array(buffer);
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
  const bom = Boolean(utf16 || (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf));
  const encodings: DecodedPreviewText['encoding'][] = utf16 ? [utf16] : bom ? ['utf-8'] : ['utf-8', 'gb18030'];
  for (const encoding of encodings) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text)) return null;
      if (text.startsWith('version https://git-lfs.github.com/spec/v1\n')) return null;
      return { text, encoding, bom };
    } catch { /* Try the next supported text encoding. */ }
  }
  return null;
}

export function getIssueVideoAttachment(href: string | undefined, owner: string, repo: string) {
  const mediaUrl = getRawMediaUrl(href);
  if (!mediaUrl) return null;
  try {
    const url = new URL(mediaUrl);
    if (url.hostname !== 'raw.githubusercontent.com') return null;
    const segments = url.pathname.slice(1).split('/').map(decodeURIComponent);
    if (segments[0]?.toLowerCase() !== owner.toLowerCase() || segments[1]?.toLowerCase() !== repo.toLowerCase()) return null;
    const marker = segments.findIndex((segment, index) => index >= 3 && segment === 'githubm-assets' && segments[index + 1] === 'issues');
    if (marker < 0) return null;
    const filename = segments[segments.length - 1] ?? '';
    const media = getPreviewMedia(filename);
    if (media?.kind !== 'video' || segments.slice(marker).some(segment => segment === '.' || segment === '..')) return null;
    return { url: mediaUrl, path: segments.slice(marker).join('/'), ref: segments.slice(2, marker).join('/'), filename, mime: media.mime };
  } catch {
    return null;
  }
}
