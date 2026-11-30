import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Button } from '@/components/ui/button';
import i18n from '@/i18n';
import { FilePreviewTooLargeError } from '@/lib/repoFilePreview';

export default function RepoPdfPreview({ loadBlob }: { loadBlob: (signal: AbortSignal) => Promise<Blob> }) {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [pageNumber, setPageNumber] = useState(1);
  const [error, setError] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let task: PDFDocumentLoadingTask | undefined;
    const load = async () => {
      const blob = await loadBlob(controller.signal);
      const pdfjs = await import('pdfjs-dist');
      const data = await blob.arrayBuffer();
      if (controller.signal.aborted) return;
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      task = pdfjs.getDocument({ data, isEvalSupported: false });
      const pdf = await task.promise;
      if (!controller.signal.aborted) setDocument(pdf);
    };
    void load().catch(failure => {
      if (!controller.signal.aborted) setError(i18n.t(failure instanceof FilePreviewTooLargeError
        ? '文件过大，请下载后查看' : '无法预览 PDF，请下载后查看'));
    });
    return () => {
      controller.abort();
      void task?.destroy().catch(() => undefined);
    };
  }, [loadBlob]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !document) return;
    let disposed = false;
    let renderTask: RenderTask | undefined;
    void document.getPage(pageNumber).then(page => {
      if (disposed) return;
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 1600 / Math.max(natural.width, natural.height, 1)) });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      renderTask = page.render({ canvas, viewport });
      return renderTask.promise.finally(() => page.cleanup());
    }).catch(() => { if (!disposed) setError(i18n.t('无法预览 PDF，请下载后查看')); });
    return () => { disposed = true; renderTask?.cancel(); };
  }, [document, pageNumber]);

  if (error || !document) {
    return <p role="status" className="text-sm text-muted-foreground">{error || i18n.t('加载预览中…')}</p>;
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-center gap-3">
        <Button size="sm" variant="outline" disabled={pageNumber <= 1} onClick={() => setPageNumber(page => page - 1)}>{i18n.t('上一页')}</Button>
        <span className="text-xs tabular-nums">{pageNumber} / {document.numPages}</span>
        <Button size="sm" variant="outline" disabled={pageNumber >= document.numPages} onClick={() => setPageNumber(page => page + 1)}>{i18n.t('下一页')}</Button>
      </div>
      <canvas ref={canvasRef} className="mx-auto h-auto max-w-full border border-border bg-white" />
    </div>
  );
}
