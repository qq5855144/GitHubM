import { lazy, Suspense, useCallback } from 'react';
import { Download, ExternalLink, FileQuestion } from 'lucide-react';
import { Button } from '@/components/ui/button';
import MediaFilePreview from '@/components/common/MediaFilePreview';
import type { GitHubContent } from '@/types/types';
import { getGitBlobRaw, getRepoFileRaw } from '@/services/github';
import { getPreviewMedia, getRawMediaUrl, MAX_MEDIA_PREVIEW_BYTES, MAX_PDF_PREVIEW_BYTES, readRepoPreviewBlob } from '@/lib/repoFilePreview';
import { FileItemIcon, formatFileSize } from './codeBrowserUtils';
import i18n from '@/i18n';

const RepoPdfPreview = lazy(() => import('./RepoPdfPreview'));

export default function RepoFilePreview({ file, owner, repo, branch, token, source, message, onRetry, onDownload }: {
  file: GitHubContent;
  owner: string;
  repo: string;
  branch: string;
  token: string;
  source: string | null;
  message?: string;
  onRetry?: () => void;
  onDownload: () => void;
}) {
  const media = file.type === 'file' || file.type === 'symlink' ? getPreviewMedia(file.name) : null;
  const mime = media?.mime;
  const maxBytes = media?.kind === 'pdf' ? MAX_PDF_PREVIEW_BYTES : MAX_MEDIA_PREVIEW_BYTES;
  const readBlob = useCallback((signal: AbortSignal) => readRepoPreviewBlob(
    file,
    () => file.type === 'file' && file.sha
      ? getGitBlobRaw(owner, repo, file.sha, token, signal)
      : getRepoFileRaw(owner, repo, file.path, branch, signal),
    maxBytes,
    mime,
  ), [file, owner, repo, branch, token, maxBytes, mime]);

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/30 px-4 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <FileItemIcon filename={file.name} isDir={false} />
          <span className="min-w-0 truncate font-mono text-sm" title={file.name}>{file.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(file.size)}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {file.download_url && <Button variant="ghost" size="icon" className="size-8" onClick={onDownload}
            aria-label={i18n.t('下载')} title={i18n.t('下载')}><Download /></Button>}
          {file.html_url?.startsWith('https://github.com/') && (
            <Button asChild variant="ghost" size="icon" className="size-8">
              <a href={file.html_url} target="_blank" rel="noopener noreferrer" aria-label={i18n.t('在 GitHub 中打开')} title={i18n.t('在 GitHub 中打开')}><ExternalLink /></a>
            </Button>
          )}
        </div>
      </div>
      {media?.kind === 'pdf' ? (
        <div className="p-4">
          <Suspense fallback={<p className="text-sm text-muted-foreground">{i18n.t('加载预览中…')}</p>}>
            <RepoPdfPreview loadBlob={readBlob} />
          </Suspense>
        </div>
      ) : media ? (
        <div className="mx-auto max-w-5xl p-3 sm:p-5">
          <MediaFilePreview kind={media.kind} name={file.name}
            src={getRawMediaUrl(file.download_url)} loadBlob={readBlob} />
        </div>
      ) : source !== null ? (
        <div className="overflow-auto p-4">
          {message && <p className="mb-3 text-xs text-muted-foreground">{message}</p>}
          {source ? <pre className="whitespace-pre font-mono text-xs text-foreground/90">{source}</pre>
            : <p className="text-sm text-muted-foreground">{i18n.t('文件内容为空')}</p>}
        </div>
      ) : (
        <div className="space-y-3 px-4 py-12 text-center">
          <FileQuestion aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">{message || i18n.t('此文件暂不支持在线预览')}</p>
          {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>{i18n.t('重试')}</Button>}
        </div>
      )}
    </section>
  );
}
