import {
  getHostedAttachmentMime, getIssueAttachmentKey, ISSUE_ATTACHMENT_ROUTE, MAX_HOSTED_ISSUE_ATTACHMENT_BYTES,
} from '../../src/lib/issueAttachmentFormat';

const DAY = 24 * 60 * 60 * 1000;
export const ISSUE_ATTACHMENT_DAILY_BYTES = 250 * 1024 * 1024;
export const ISSUE_ATTACHMENT_DAILY_FILES = 100;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, If-Range',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range, ETag',
  'Access-Control-Max-Age': '86400',
};

interface UploadDependencies {
  bucket?: R2Bucket;
  authenticate: (request: Request) => Promise<string | null>;
  reserveQuota: (userHash: string, bytes: number) => Promise<boolean>;
}

function json(data: object, status: number): Response {
  return Response.json(data, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } });
}

function githubRead(path: string, authorization: string): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    redirect: 'manual',
    headers: { Authorization: authorization, Accept: 'application/vnd.github+json', 'User-Agent': 'GitHubM-Issue-Attachments' },
  });
}

async function checkIssueAccess(repoPath: string, issue: string | null, authorization: string): Promise<Response | null> {
  const response = await githubRead(repoPath, authorization);
  if (response.status === 404) return json({ error: 'target_unavailable' }, 404);
  if (!response.ok) return json({ error: 'github_unavailable' }, 502);
  const repo = await response.json() as {
    private?: boolean; visibility?: string; archived?: boolean; disabled?: boolean;
    has_issues?: boolean; permissions?: { push?: boolean };
  };
  if (repo.private !== false || repo.visibility !== 'public') {
    return json({ error: 'public_repo_required' }, 403);
  }
  if (!repo.has_issues || repo.archived || repo.disabled) return json({ error: 'target_unavailable' }, 403);
  if (issue !== null) {
    const issueResponse = await githubRead(`${repoPath}/issues/${issue}`, authorization);
    if (issueResponse.status === 404) return json({ error: 'target_unavailable' }, 404);
    if (!issueResponse.ok) return json({ error: 'github_unavailable' }, 502);
    const details = await issueResponse.json() as { locked?: boolean; pull_request?: unknown };
    if (details.pull_request || (details.locked && !repo.permissions?.push)) {
      return json({ error: 'target_unavailable' }, 403);
    }
  }
  return null;
}

function safeKeyFilename(name: string): string {
  const extension = /\.[a-z0-9]{1,12}$/i.exec(name)?.[0] ?? '';
  const basename = name.slice(0, name.length - extension.length);
  const safeBase = basename.replace(/[^a-z0-9_.-]+/gi, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 66);
  return `${safeBase || 'file'}${extension}`;
}

async function upload(request: Request, url: URL, deps: UploadDependencies, bucket: R2Bucket): Promise<Response> {
  const owner = url.searchParams.get('owner') ?? '';
  const repo = url.searchParams.get('repo') ?? '';
  const issue = url.searchParams.get('issue');
  const name = url.searchParams.get('name')?.trim() ?? '';
  const size = Number(url.searchParams.get('size'));
  if (!/^[a-z\d][a-z\d-]{0,99}$/i.test(owner) || !/^[a-z\d_.-]{1,100}$/i.test(repo)
    || repo === '.' || repo === '..' || (issue !== null && !/^[1-9]\d{0,12}$/.test(issue))) {
    return json({ error: 'invalid_target' }, 400);
  }
  if (!name || name.length > 255 || /[\p{Cc}\\/]/u.test(name) || !Number.isSafeInteger(size) || size <= 0 || !request.body) {
    return json({ error: 'invalid_file' }, 400);
  }
  if (size > MAX_HOSTED_ISSUE_ATTACHMENT_BYTES) return json({ error: 'file_too_large' }, 413);
  const length = request.headers.get('Content-Length');
  if (length !== null && Number(length) !== size) return json({ error: 'invalid_file' }, 400);

  const userHash = await deps.authenticate(request);
  if (!userHash) return json({ error: 'unauthorized' }, 401);
  const denied = await checkIssueAccess(`/repos/${owner}/${repo}`, issue, request.headers.get('Authorization') ?? '');
  if (denied) return denied;
  if (!await deps.reserveQuota(userHash, size)) return json({ error: 'daily_quota' }, 429);

  const key = `${crypto.randomUUID()}/${safeKeyFilename(name)}`;
  const mime = getHostedAttachmentMime(key);
  const filename = encodeURIComponent(name).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  // R2 needs a known length. The stream rejects bodies larger or smaller than the reserved quota.
  const { readable, writable } = new FixedLengthStream(size);
  await Promise.all([
    request.body.pipeTo(writable),
    bucket.put(key, readable, {
      httpMetadata: {
        contentType: mime,
        contentDisposition: `${mime === 'application/octet-stream' ? 'attachment' : 'inline'}; filename*=UTF-8''${filename}`,
      },
    }),
  ]);
  return json({ path: `${ISSUE_ATTACHMENT_ROUTE}/${key}` }, 201);
}

function parseRange(input: string, size: number): { offset: number; length: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(input);
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const length = Math.min(Number(match[2]), size);
    return length > 0 ? { offset: size - length, length } : null;
  }
  const offset = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return offset <= end ? { offset, length: end - offset + 1 } : null;
}

async function download(request: Request, bucket: R2Bucket, key: string): Promise<Response> {
  const headers = new Headers({
    ...CORS,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=3600',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
  });
  const rangeHeader = request.headers.get('Range');
  const headOnly = request.method === 'HEAD';
  // A full GET needs one R2 read. A range request needs the length to validate suffixes and return 416.
  const metadata = headOnly || rangeHeader ? await bucket.head(key) : await bucket.get(key);
  if (!metadata) return json({ error: 'attachment_not_found' }, 404);
  metadata.writeHttpMetadata(headers);
  headers.set('ETag', metadata.httpEtag);

  const ifRange = request.headers.get('If-Range');
  const useRange = !headOnly && rangeHeader && (!ifRange || ifRange === metadata.httpEtag);
  const range = useRange ? parseRange(rangeHeader, metadata.size) : null;
  if (useRange && !range) {
    headers.set('Content-Range', `bytes */${metadata.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) {
    headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${metadata.size}`);
  }
  headers.set('Content-Length', String(range?.length ?? metadata.size));
  if (headOnly) return new Response(null, { headers });
  const object = 'body' in metadata ? metadata as R2ObjectBody : await bucket.get(key, range ? { range } : {});
  if (!object) return json({ error: 'attachment_not_found' }, 404);
  return new Response(object.body, { headers, status: range ? 206 : 200 });
}

export async function routeIssueAttachment(request: Request, url: URL, deps: UploadDependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (url.pathname === ISSUE_ATTACHMENT_ROUTE && request.method === 'GET') {
    return json({ available: Boolean(deps.bucket) }, 200);
  }
  if (!deps.bucket) return json({ error: 'storage_unavailable' }, 503);
  if (url.pathname === ISSUE_ATTACHMENT_ROUTE && request.method === 'POST') {
    return upload(request, url, deps, deps.bucket);
  }
  const key = getIssueAttachmentKey(url.pathname);
  if (key && (request.method === 'GET' || request.method === 'HEAD')) {
    return download(request, deps.bucket, key);
  }
  return json({ error: 'not_found' }, 404);
}

export function attachmentQuotaDay(now = Date.now()): number {
  return Math.floor(now / DAY);
}
