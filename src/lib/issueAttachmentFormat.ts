export const ISSUE_ATTACHMENT_ROUTE = '/v1/issue-attachments';
export const MAX_HOSTED_ISSUE_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const ATTACHMENT_KEY = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,89}$/;

export function getIssueAttachmentKey(path: string): string | null {
  const key = path.slice(ISSUE_ATTACHMENT_ROUTE.length + 1);
  return path.startsWith(`${ISSUE_ATTACHMENT_ROUTE}/`) && ATTACHMENT_KEY.test(key) ? key : null;
}

const INLINE_TYPES: Record<string, string> = {
  avif: 'image/avif', bmp: 'image/bmp', gif: 'image/gif', ico: 'image/x-icon',
  jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  m4v: 'video/mp4', mov: 'video/quicktime', mp4: 'video/mp4', ogv: 'video/ogg', webm: 'video/webm',
};

export function getHostedAttachmentMime(filename: string): string {
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1].toLowerCase() ?? '';
  return Object.prototype.hasOwnProperty.call(INLINE_TYPES, extension)
    ? INLINE_TYPES[extension] : 'application/octet-stream';
}
