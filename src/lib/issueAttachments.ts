import { createFileContent, getRepo, getToken } from '@/services/github';
import { getPreviewMedia } from '@/lib/repoFilePreview';
import i18n from '@/i18n';

const MAX_ATTACHMENT_MIB = 8;
const ATTACHMENT_PATH = /^\/(?:user-attachments\/assets|[\w.-]+\/[\w.-]+\/assets\/\d+)\/[a-f\d-]+$/i;

function parseHttpsUrl(href: string): URL | null {
  try {
    const url = new URL(href);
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
  return file.size > MAX_ATTACHMENT_MIB * 1024 * 1024
    ? i18n.t('文件超过 {{size}}，请压缩后再上传', { size: `${MAX_ATTACHMENT_MIB} MB` })
    : null;
}

export class AttachmentPermissionDenied extends Error {}

function isRepositoryPermissionError(error: unknown) {
  const { status, rateLimited } = (error as { status?: number; rateLimited?: boolean } | null) ?? {};
  const message = error instanceof Error ? error.message : '';
  if (status === 404) return true;
  if (status === 403) return !rateLimited && !/rate limit|abuse detection/i.test(message);
  return (status === 409 || status === 422)
    && /protected branch|branch protection|repository rule violations|changes must be made through a pull request/i.test(message);
}

export async function getIssueAttachmentRepository(owner: string, repo: string) {
  try {
    const data = await getRepo(owner, repo);
    if (!data.archived && !data.disabled && data.permissions?.push && data.default_branch) {
      return { owner, repo, branch: data.default_branch };
    }
    throw new AttachmentPermissionDenied();
  } catch (error) {
    if (isRepositoryPermissionError(error)) throw new AttachmentPermissionDenied();
    throw error;
  }
}

interface UploadAttachmentParams {
  file: File;
  target: Awaited<ReturnType<typeof getIssueAttachmentRepository>>;
  token: string;
  signal: AbortSignal;
}

export async function uploadIssueAttachmentToRepository({
  file, target, token, signal,
}: UploadAttachmentParams): Promise<string> {
  ensureUploadSession(token, signal);
  const invalid = validateAttachment(file);
  if (invalid) throw new Error(invalid);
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
    if (isRepositoryPermissionError(error)) throw new AttachmentPermissionDenied();
    throw error;
  }
  ensureUploadSession(token, signal);
  const url = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${path}`;
  const label = file.name.replace(/[\r\n]+/g, ' ').replace(/[\\[\]]/g, '\\$&');
  return `${resolveMime(file).startsWith('image/') ? '!' : ''}[${label}](${url})`;
}

function ensureUploadSession(token: string, signal: AbortSignal) {
  if (signal.aborted || token !== getToken()) throw new DOMException('Upload cancelled', 'AbortError');
}
