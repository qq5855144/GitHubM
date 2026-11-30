import { useState } from 'react';
import i18n from '@/i18n';

export default function GitHubIssueVideo({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      {!failed && (
        <video
          aria-label={i18n.t('视频附件')}
          className="my-2 block max-h-[65dvh] w-full max-w-2xl rounded-lg bg-black"
          controls
          playsInline
          preload="none"
          src={url}
          onError={() => setFailed(true)}
        />
      )}
      <a href={url} target="_blank" rel="noopener noreferrer">{i18n.t('在 GitHub 查看附件')}</a>
    </>
  );
}
