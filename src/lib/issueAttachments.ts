import { createFileContent, getRepo, getToken } from '@/services/github';
import i18n from '@/i18n';
import {
  getHostedAttachmentMime, getIssueAttachmentKey, ISSUE_ATTACHMENT_ROUTE, MAX_HOSTED_ISSUE_ATTACHMENT_BYTES,
} from './issueAttachmentFormat';

/**
 * 单文件上限。
 * contents API 会对内容做 base64 编码，请求体约为原文件的 1.34 倍；
 * 实测同一 PAT 上传 1/3/5/6/8MB 均返回 201，10MB 起开始 401 / 连接被重置。
 * 因此这里留出余量取 8MB，而不是原来的 5MB。
 */
export const MAX_FILE_SIZE = 8 * 1024 * 1024;
const ASSET_DIR = 'githubm-assets/issues';
const HOSTED_ORIGIN = 'https://githubm-stats-pages.pages.dev';
const ATTACHMENT_SERVICE_ORIGIN = import.meta.env.VITE_ISSUE_ATTACHMENTS_API_URL?.trim().replace(/\/+$/, '') || HOSTED_ORIGIN;

export function getHostedIssueVideo(href: string | undefined) {
  if (!href) return null;
  try {
    const url = new URL(href);
    if (url.username || url.password || (url.origin !== HOSTED_ORIGIN && url.origin !== ATTACHMENT_SERVICE_ORIGIN)) return null;
    const key = getIssueAttachmentKey(url.pathname);
    if (!key || !getHostedAttachmentMime(key).startsWith('video/')) return null;
    return { url: url.href, filename: key.split('/')[1] };
  } catch {
    return null;
  }
}

/** 浏览器未给出 file.type 时，用扩展名兜底判断是否图片 */
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif']);
const EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  pdf: 'application/pdf',
  zip: 'application/zip',
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
};

function getExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function resolveMime(file: File): string {
  if (file.type) return file.type;
  return EXT_MIME[getExtension(file.name)] || 'application/octet-stream';
}

export function isImageAttachment(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  return IMAGE_EXT.has(getExtension(file.name));
}

/** 读取文件为纯 base64（不使用 readAsDataURL，避免 text/* 被按字符集改写导致内容损坏） */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const buffer = reader.result as ArrayBuffer;
      const bytes = new Uint8Array(buffer);
      let binary = '';
      // 分块拼接，避免大文件时 apply/spread 造成栈溢出
      const CHUNK = 8192;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
      }
      resolve(btoa(binary));
    };
    reader.onerror = () => reject(new Error(i18n.t('读取文件失败')));
    reader.readAsArrayBuffer(file);
  });
}

function sanitizeName(name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  const base = dot > 0 ? name.slice(0, dot) : name;
  const safeBase = base.replace(/[^\w.-]+/g, '-').slice(0, 40) || 'file';
  const safeExt = ext.replace(/[^\w.]+/g, '').slice(0, 10);
  return `${safeBase}${safeExt}`;
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

function timestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 上传前的本地校验，返回错误文案；通过校验返回 null。
 * 这里把可能失败的原因尽量前置，避免用户等上传完才看到错误。
 */
export function validateAttachment(file: File, sizeLimit = MAX_FILE_SIZE): string | null {
  if (!file.name || file.name.trim().length === 0) return i18n.t('文件名无效，请重命名后再上传');
  if (file.size === 0) return i18n.t('文件内容为空，无法上传');
  if (file.size > sizeLimit) {
    return i18n.t('文件超过 {{size}}，请压缩后再上传', { size: formatFileSize(sizeLimit) });
  }
  return null;
}

interface UploadAttachmentParams {
  owner: string;
  repo: string;
  issueNumber?: number;
  file: File;
  target: IssueAttachmentTarget;
  token: string;
  signal: AbortSignal;
}

interface IssueAttachmentTarget {
  hosted: boolean;
  canWrite: boolean;
  branch: string;
}

export async function getIssueAttachmentTarget(owner: string, repo: string): Promise<IssueAttachmentTarget> {
  const data = await getRepo(owner, repo);
  return {
    hosted: data.private === false && data.visibility !== 'internal',
    canWrite: data.permissions?.push === true,
    branch: data.default_branch,
  };
}

function attachmentMarkdown(name: string, url: string, inlineImage: boolean): string {
  const label = name.replace(/[\r\n]+/g, ' ').replace(/[\\[\]]/g, '\\$&');
  return `${inlineImage ? '!' : ''}[${label}](${url})`;
}

function ensureUploadSession(token: string, signal: AbortSignal) {
  if (signal.aborted || token !== getToken()) throw new DOMException('Upload cancelled', 'AbortError');
}

async function uploadHostedAttachment({
  owner, repo, issueNumber, file, token, signal,
}: UploadAttachmentParams): Promise<string | null> {
  const invalid = validateAttachment(file, MAX_HOSTED_ISSUE_ATTACHMENT_BYTES);
  if (invalid) throw new Error(invalid);
  const url = new URL(ISSUE_ATTACHMENT_ROUTE, ATTACHMENT_SERVICE_ORIGIN);
  url.search = new URLSearchParams({ owner, repo, name: file.name, size: String(file.size) }).toString();
  if (issueNumber !== undefined) url.searchParams.set('issue', String(issueNumber));
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
    credentials: 'omit',
    redirect: 'error',
    body: file,
    signal,
  });
  const payload = await response.json().catch(() => null) as { path?: string; error?: string } | null;
  if ((response.status === 404 && payload?.error === 'not_found')
    || (response.status === 503 && payload?.error === 'storage_unavailable')) return null;
  if (response.status === 401) throw new Error(i18n.t('GitHub 登录已失效，请重新登录'));
  if (response.status === 429) throw new Error(i18n.t('已达今日附件上传额度，请稍后重试'));
  if (response.status === 403 || response.status === 404) throw new Error(i18n.t('当前议题不允许上传公开附件'));
  if (response.status === 413) {
    throw new Error(i18n.t('文件超过 {{size}}，请压缩后再上传', { size: formatFileSize(MAX_HOSTED_ISSUE_ATTACHMENT_BYTES) }));
  }
  const path = payload?.path;
  if (!response.ok || !path || !getIssueAttachmentKey(path)) throw new Error(i18n.t('附件上传失败，请稍后重试'));
  return attachmentMarkdown(file.name, new URL(path, url).href, getHostedAttachmentMime(path).startsWith('image/'));
}

export async function uploadIssueAttachment(params: UploadAttachmentParams): Promise<string> {
  const { owner, repo, file, target, signal, token } = params;
  ensureUploadSession(token, signal);
  if (target.hosted) {
    const hosted = await uploadHostedAttachment(params);
    if (hosted) return hosted;
    if (!target.canWrite) throw new Error(i18n.t('公开附件服务暂不可用，请稍后重试'));
  }
  if (!target.canWrite) throw new Error(i18n.t('上传私有仓库附件需要仓库写入权限'));
  const invalid = validateAttachment(file);
  if (invalid) throw new Error(invalid);
  const suffix = Math.random().toString(36).slice(2, 7);
  const path = `${ASSET_DIR}/${timestamp()}-${suffix}-${sanitizeName(file.name)}`;
  const content = await fileToBase64(file);
  ensureUploadSession(token, signal);
  await createFileContent(owner, repo, path, {
    message: `chore(assets): 上传 Issue 附件 ${file.name}`,
    content,
    branch: target.branch,
  });

  const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(target.branch)}/${encodePath(path)}`;
  return attachmentMarkdown(file.name, rawUrl, isImageAttachment(file));
}
