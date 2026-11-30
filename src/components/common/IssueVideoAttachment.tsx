import { useCallback } from 'react';
import MediaFilePreview from '@/components/common/MediaFilePreview';
import { getRepoFileRaw } from '@/services/github';
import { getIssueVideoAttachment, MAX_MEDIA_PREVIEW_BYTES, readRepoPreviewBlob } from '@/lib/repoFilePreview';

export default function IssueVideoAttachment({ owner, repo, media }: {
  owner: string;
  repo: string;
  media: NonNullable<ReturnType<typeof getIssueVideoAttachment>>;
}) {
  const { path, ref, mime, url, filename } = media;
  const loadBlob = useCallback((signal: AbortSignal) => readRepoPreviewBlob(
    { size: 0 },
    () => getRepoFileRaw(owner, repo, path, ref, signal),
    MAX_MEDIA_PREVIEW_BYTES,
    mime,
  ), [owner, repo, path, ref, mime]);

  return (
    <span className="my-2 inline-block w-full max-w-2xl align-top">
      <MediaFilePreview kind="video" src={url} name={filename} loadBlob={loadBlob} preload="none" />
    </span>
  );
}
