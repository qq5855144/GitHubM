import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Loader2, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  AttachmentPermissionDenied, getIssueAttachmentRepository,
  uploadIssueAttachmentToRepository, validateAttachment,
} from '@/lib/issueAttachments';
import { getToken } from '@/services/github';
import { toast } from 'sonner';
import i18n from '@/i18n';

interface IssueAttachmentButtonProps {
  owner: string;
  repo: string;
  webUrl: string;
  disabled?: boolean;
  onInsert: (markdown: string) => void;
  onUploadingChange: (busy: boolean) => void;
}

export default function IssueAttachmentButton({
  owner, repo, webUrl, disabled, onInsert, onUploadingChange,
}: IssueAttachmentButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);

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
      const invalid = validateAttachment(file);
      if (invalid) toast.error(`${file.name}：${invalid}`);
      return !invalid;
    });
    if (accepted.length === 0) return;

    const controller = new AbortController();
    const { signal } = controller;
    uploadRef.current = controller;
    setBusy(true);
    onUploadingChange(true);
    const sessionActive = () => !signal.aborted && token === getToken();
    try {
      const target = await getIssueAttachmentRepository(owner, repo);
      for (const [index, file] of accepted.entries()) {
        if (!sessionActive()) return;
        setProgress({ current: index + 1, total: accepted.length });
        try {
          const markdown = await uploadIssueAttachmentToRepository({ file, target, token, signal });
          if (!sessionActive()) return;
          onInsert(markdown);
        } catch (error) {
          if (!sessionActive()) return;
          if (error instanceof AttachmentPermissionDenied) throw error;
          const reason = error instanceof Error ? error.message : i18n.t('上传失败');
          toast.error(`${file.name}：${reason}`);
        }
      }
    } catch (error) {
      if (!sessionActive()) return;
      if (error instanceof AttachmentPermissionDenied) setPermissionDenied(true);
      else toast.error(error instanceof Error ? error.message : i18n.t('上传失败'));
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
    <div className="flex items-center gap-1.5">
      <input ref={inputRef} type="file" multiple className="hidden" onChange={handleChange} />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 text-xs border border-border text-muted-foreground hover:bg-secondary gap-1 shrink-0"
        disabled={busy || disabled || !owner || !repo}
        onClick={() => inputRef.current?.click()}
        title={i18n.t('上传附件到仓库')}
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Paperclip className="w-3.5 h-3.5" />}
        {label}
      </Button>
      <AlertDialog open={permissionDenied} onOpenChange={setPermissionDenied}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{i18n.t('没有附件上传权限')}</AlertDialogTitle>
            <AlertDialogDescription>
              {i18n.t('当前账号或令牌没有权限写入仓库分支，可以在 GitHub 网页上传附件。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{i18n.t('关闭')}</AlertDialogCancel>
            <Button asChild>
              <a href={webUrl} target="_blank" rel="noopener noreferrer" onClick={() => setPermissionDenied(false)}>
                {i18n.t('在 GitHub 网页上传附件')}
              </a>
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
