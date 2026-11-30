import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Loader2, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatFileSize, getIssueAttachmentTarget, uploadIssueAttachment, validateAttachment } from '@/lib/issueAttachments';
import { MAX_HOSTED_ISSUE_ATTACHMENT_BYTES } from '@/lib/issueAttachmentFormat';
import { getToken } from '@/services/github';
import { toast } from 'sonner';
import i18n from '@/i18n';

interface IssueAttachmentButtonProps {
  owner: string;
  repo: string;
  issueNumber?: number;
  disabled?: boolean;
  onInsert: (markdown: string) => void;
  onUploadingChange: (busy: boolean) => void;
}

export default function IssueAttachmentButton({
  owner, repo, issueNumber, disabled, onInsert, onUploadingChange,
}: IssueAttachmentButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);

  useEffect(() => () => {
    if (!uploadRef.current) return;
    uploadRef.current.abort();
    onUploadingChange(false);
  }, [onUploadingChange]);

  const handleChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (files.length === 0 || disabled || uploadRef.current) return;
    const token = getToken();
    if (!token) {
      toast.error(i18n.t('请先登录 GitHub'));
      return;
    }

    // 先把本地就能判定失败的挑出来，避免用户白等一轮上传
    const accepted = files.filter((file) => {
      const invalid = validateAttachment(file, MAX_HOSTED_ISSUE_ATTACHMENT_BYTES);
      if (invalid) toast.error(`${file.name}：${invalid}`);
      return !invalid;
    });
    if (accepted.length === 0) return;

    const controller = new AbortController();
    const { signal } = controller;
    uploadRef.current = controller;
    setBusy(true);
    onUploadingChange(true);
    let uploaded = 0;
    let failed = 0;
    try {
      const target = await getIssueAttachmentTarget(owner, repo);
      for (let i = 0; i < accepted.length; i += 1) {
        if (signal.aborted || token !== getToken()) return;
        const file = accepted[i];
        setProgress({ current: i + 1, total: accepted.length });
        try {
          const markdown = await uploadIssueAttachment({ owner, repo, issueNumber, file, target, token, signal });
          if (signal.aborted || token !== getToken()) return;
          onInsert(markdown);
          uploaded += 1;
        } catch (error) {
          if (signal.aborted || token !== getToken()) return;
          failed += 1;
          const reason = error instanceof Error ? error.message : i18n.t('上传失败');
          toast.error(`${file.name}：${reason}`);
        }
      }
      if (uploaded > 0 && failed === 0) {
        toast.success(`${i18n.t('已插入')} ${uploaded} ${i18n.t('个附件')}`);
      } else if (uploaded > 0) {
        toast.warning(
          `${i18n.t('已插入')} ${uploaded} ${i18n.t('个附件')}，${failed} ${i18n.t('个失败')}`,
        );
      }
    } catch (error) {
      if (!signal.aborted && token === getToken()) {
        toast.error(error instanceof Error ? error.message : i18n.t('上传失败'));
      }
    } finally {
      uploadRef.current = null;
      if (!signal.aborted) {
        setBusy(false);
        setProgress(null);
        onUploadingChange(false);
      }
    }
  };

  const label = busy
    ? progress && progress.total > 1
      ? `${i18n.t('上传中')} ${progress.current}/${progress.total}`
      : i18n.t('上传中…')
    : i18n.t('图片/文件');

  return (
    <>
      <input ref={inputRef} type="file" multiple className="hidden" onChange={handleChange} />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 text-xs border border-border text-muted-foreground hover:bg-secondary gap-1 shrink-0"
        disabled={busy || disabled || !owner || !repo}
        onClick={() => inputRef.current?.click()}
        title={`${i18n.t('公开仓库的附件可通过链接访问')} (≤ ${formatFileSize(MAX_HOSTED_ISSUE_ATTACHMENT_BYTES)})`}
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Paperclip className="w-3.5 h-3.5" />}
        {label}
      </Button>
    </>
  );
}
