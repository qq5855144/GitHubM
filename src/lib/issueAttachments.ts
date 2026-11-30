import { createFileContent, getRepo, getToken } from '@/services/github';
import { getPreviewMedia } from '@/lib/repoFilePreview';
import i18n from '@/i18n';

const API_ORIGIN = 'https://api.github.com';
const UPLOAD_POLICY = `${API_ORIGIN}/mobile/upload/policy`;
const MIB = 1024 * 1024;
const MAX_REPOSITORY_ATTACHMENT_SIZE = 8 * MIB;
const ATTACHMENT_PATH = /^\/(?:user-attachments\/assets|[\w.-]+\/[\w.-]+\/assets\/\d+)\/[a-f\d-]+$/i;
const S3_HOST = /^(?:[a-z\d.-]+\.)?s3(?:[.-][a-z\d-]+)*\.amazonaws\.com(?:\.cn)?$/i;

function parseHttpsUrl(href: string, base?: string): URL | null {
  try {
    const url = new URL(href, base);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
  } catch {
    return null;
  }
}

export function getGitHubAttachmentUrl(href: string | undefined): string | null {
  if (!href) return null;
  const url = parseHttpsUrl(href);
  return url?.origin === 'https://github.com' && ATTACHMENT_PATH.test(url.pathname) ? url.href : null;
}

function resolveMime(file: File): string {
  const preview = getPreviewMedia(file.name);
  if (!file.type || file.type === 'application/octet-stream') return preview?.mime ?? 'application/octet-stream';
  return file.type;
}

export function validateAttachment(file: File): string | null {
  if (!file.name.trim()) return i18n.t('文件名无效，请重命名后再上传');
  if (!file.size) return i18n.t('文件内容为空，无法上传');
  const mime = resolveMime(file);
  const limit = mime.startsWith('image/') ? 10 : mime.startsWith('video/') ? 100 : 25;
  return file.size > limit * MIB ? i18n.t('文件超过 {{size}}，请压缩后再上传', { size: `${limit} MB` }) : null;
}

export type IssueAttachmentTarget = { subject_id: string } | { repository_id: number };

export async function getIssueAttachmentTarget(owner: string, repo: string, subjectId?: string): Promise<IssueAttachmentTarget> {
  if (subjectId) return { subject_id: subjectId };
  const data = await getRepo(owner, repo);
  return { repository_id: data.id };
}

interface UploadAttachmentParams {
  file: File;
  target: IssueAttachmentTarget;
  token: string;
  signal: AbortSignal;
}

interface UploadPolicy {
  upload_url?: string;
  form?: Record<string, unknown>;
  header?: Record<string, unknown>;
  asset?: { name?: string; href?: string };
  asset_upload_url?: string;
}

export class AttachmentPolicyDenied extends Error {
  constructor(status: number) {
    super(`${i18n.t('GitHub 拒绝了直传请求，请使用 GitHub 网页上传')}（HTTP ${status}）`);
  }
}

export async function getIssueAttachmentRepository(owner: string, repo: string) {
  const data = await getRepo(owner, repo);
  return !data.archived && !data.disabled && data.permissions?.push && data.default_branch
    ? { owner, repo, branch: data.default_branch }
    : null;
}

export async function uploadIssueAttachmentToRepository({
  file, target, token, signal,
}: Omit<UploadAttachmentParams, 'target'> & { target: NonNullable<Awaited<ReturnType<typeof getIssueAttachmentRepository>>> }): Promise<string> {
  ensureUploadSession(token, signal);
  const invalid = validateAttachment(file);
  if (invalid) throw new Error(invalid);
  if (file.size > MAX_REPOSITORY_ATTACHMENT_SIZE) {
    throw new Error(i18n.t('仓库上传最多支持 8 MB，请使用 GitHub 网页上传此文件'));
  }
  const { owner, repo, branch } = target;
  const safeName = file.name.replace(/[^\w.-]+/g, '-');
  const dot = safeName.lastIndexOf('.');
  const shortName = dot > 0 ? safeName.slice(0, dot).slice(0, 70) + safeName.slice(dot, dot + 12) : safeName.slice(0, 70);
  const path = `githubm-assets/issues/${crypto.randomUUID()}-${shortName}`;
  const { fileToBase64 } = await import('@/components/code/codeBrowserUtils');
  const content = await fileToBase64(file);
  ensureUploadSession(token, signal);
  try {
    await createFileContent(owner, repo, path, {
      message: `chore(assets): add Issue attachment ${shortName}`,
      content,
      branch,
    });
  } catch (error) {
    const status = (error as { status?: number } | null)?.status;
    if ([403, 404, 409, 422].includes(status ?? 0)) {
      throw new Error(`${i18n.t('仓库拒绝写入附件，请检查令牌写权限和分支规则，或使用 GitHub 网页上传')}（HTTP ${status}）`);
    }
    throw error;
  }
  ensureUploadSession(token, signal);
  const url = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${path}`;
  // Legacy repository videos use labeled links so the repository media loader can resolve them.
  return attachmentMarkdown(file.name, url, resolveMime(file), false);
}

function ensureUploadSession(token: string, signal: AbortSignal) {
  if (signal.aborted || token !== getToken()) throw new DOMException('Upload cancelled', 'AbortError');
}

async function fetchAttachment(url: string | URL, options: RequestInit, token: string, signal: AbortSignal) {
  ensureUploadSession(token, signal);
  try {
    return await fetch(url, { ...options, credentials: 'omit', redirect: 'error', signal });
  } catch {
    ensureUploadSession(token, signal);
    throw new Error(i18n.t('当前环境无法直传附件，请使用 GitHub 网页上传'));
  }
}

async function readJSON<T>(response: Response): Promise<T | null> {
  try {
    const data: unknown = await response.json();
    return data && typeof data === 'object' && !Array.isArray(data) ? data as T : null;
  } catch {
    return null;
  }
}

async function requireGitHubSuccess(response: Response, stage: 'policy' | 'confirm') {
  if (response.ok) return;
  if (response.status === 401) throw new Error(i18n.t('GitHub 登录已失效，请重新登录'));
  if (response.status === 429 || response.headers.has('Retry-After') || response.headers.get('X-RateLimit-Remaining') === '0') {
    throw new Error(i18n.t('GitHub 上传请求受限，请稍后重试'));
  }
  if ([403, 404].includes(response.status)) {
    if (stage === 'policy') throw new AttachmentPolicyDenied(response.status);
    throw new Error(`${i18n.t('GitHub 未确认附件上传')}（HTTP ${response.status}）`);
  }
  const detail = await readJSON<{ message?: string; errors?: Array<{ field?: string }> }>(response);
  if (response.status === 413 || (Array.isArray(detail?.errors) && detail.errors.some(error => error?.field === 'size'))) {
    throw new Error(i18n.t('文件超过 GitHub 对当前仓库的上传大小限制'));
  }
  const message = stage === 'policy' ? i18n.t('GitHub 未签发附件上传凭据') : i18n.t('GitHub 未确认附件上传');
  const reason = typeof detail?.message === 'string' ? detail.message : `HTTP ${response.status}`;
  throw new Error(`${message}（${reason}）`);
}

function attachmentMarkdown(name: string, url: string, mime: string, nativeVideo = true): string {
  if (nativeVideo && mime.startsWith('video/')) return url;
  const label = name.replace(/[\r\n]+/g, ' ').replace(/[\\[\]]/g, '\\$&');
  return `${mime.startsWith('image/') ? '!' : ''}[${label}](${url})`;
}

export async function uploadIssueAttachment({ file, target, token, signal }: UploadAttachmentParams): Promise<string> {
  ensureUploadSession(token, signal);
  const invalid = validateAttachment(file);
  if (invalid) throw new Error(invalid);
  const contentType = resolveMime(file);
  const apiHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  const response = await fetchAttachment(UPLOAD_POLICY, {
    headers: apiHeaders,
    method: 'POST',
    body: JSON.stringify({ ...target, name: file.name, size: file.size, content_type: contentType }),
  }, token, signal);
  await requireGitHubSuccess(response, 'policy');
  const policy = await readJSON<UploadPolicy>(response);
  const storage = typeof policy?.upload_url === 'string' ? parseHttpsUrl(policy.upload_url) : null;
  const confirmation = typeof policy?.asset_upload_url === 'string'
    ? parseHttpsUrl(policy.asset_upload_url, API_ORIGIN) : null;
  if (!storage || !S3_HOST.test(storage.hostname) || !policy?.form || typeof policy.form !== 'object' || Array.isArray(policy.form)
    || (policy.asset_upload_url && confirmation?.origin !== API_ORIGIN)) {
    throw new Error(i18n.t('GitHub 返回了无效的附件上传地址'));
  }

  const form = new FormData();
  for (const [key, value] of Object.entries(policy.form)) {
    if (typeof value === 'string' && key !== 'file') form.append(key, value);
  }
  form.append('file', file.type === contentType ? file : file.slice(0, file.size, contentType),
    typeof policy.asset?.name === 'string' && policy.asset.name ? policy.asset.name : file.name);

  // The upload is authenticated by the signed form. Only the GitHub API receives the GitHub token.
  const storageHeaders = new Headers();
  for (const [key, value] of Object.entries(policy.header ?? {})) {
    if (/^x-amz-[a-z\d-]+$/i.test(key) && typeof value === 'string') storageHeaders.set(key, value);
  }
  const uploaded = await fetchAttachment(storage, { method: 'POST', headers: storageHeaders, body: form }, token, signal);
  if (!uploaded.ok) {
    throw new Error(`${i18n.t('附件上传失败，请稍后重试')}（HTTP ${uploaded.status}）`);
  }
  const storageAsset = await readJSON<{ href?: string }>(uploaded);
  let href = getGitHubAttachmentUrl(storageAsset?.href);
  if (!href && confirmation) {
    const confirmed = await fetchAttachment(confirmation, { headers: apiHeaders, method: 'PUT', body: '' }, token, signal);
    await requireGitHubSuccess(confirmed, 'confirm');
    const asset = await readJSON<{ href?: string; asset?: { href?: string } }>(confirmed);
    href = getGitHubAttachmentUrl(asset?.href ?? asset?.asset?.href ?? policy.asset?.href);
  }
  ensureUploadSession(token, signal);
  if (!href) throw new Error(i18n.t('GitHub 未返回有效的附件链接'));
  return attachmentMarkdown(file.name, href, contentType);
}
