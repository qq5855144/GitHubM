import { useEffect, useState } from 'react';
import type { PreviewMediaKind } from '@/lib/repoFilePreview';
import { FilePreviewTooLargeError } from '@/lib/repoFilePreview';
import i18n from '@/i18n';

export default function MediaFilePreview({ kind, src, name, loadBlob, preload = 'metadata' }: {
  kind: Exclude<PreviewMediaKind, 'pdf'>;
  src?: string;
  name: string;
  loadBlob: (signal: AbortSignal) => Promise<Blob>;
  preload?: 'metadata' | 'none';
}) {
  const [useBlob, setUseBlob] = useState(!src);
  const [objectUrl, setObjectUrl] = useState<string>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!useBlob) return;
    const controller = new AbortController();
    let url: string | undefined;
    void loadBlob(controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setObjectUrl(url);
    }).catch(failure => {
      if (!controller.signal.aborted) {
        setError(i18n.t(failure instanceof FilePreviewTooLargeError
          ? '文件过大，请下载后查看' : '无法加载媒体，请下载后查看'));
      }
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [loadBlob, useBlob]);

  const source = useBlob ? objectUrl : src;
  const onError = () => {
    if (useBlob) setError(i18n.t('设备不支持此媒体格式，请下载后查看'));
    else setUseBlob(true);
  };
  if (error) return <span role="status" className="block py-2 text-sm text-muted-foreground">{error}</span>;
  if (!source) return <span role="status" className="block py-2 text-sm text-muted-foreground">{i18n.t('加载预览中…')}</span>;
  if (kind === 'image') {
    return <img src={source} alt={name} onError={onError} className="mx-auto max-h-[65dvh] max-w-full rounded-lg object-contain" />;
  }
  if (kind === 'audio') {
    return <audio src={source} aria-label={name} onError={onError} controls preload={preload} className="block w-full max-w-xl" />;
  }
  return <video src={source} aria-label={name} onError={onError} controls playsInline preload={preload}
    className="block max-h-[65dvh] w-full rounded-lg bg-black" />;
}
