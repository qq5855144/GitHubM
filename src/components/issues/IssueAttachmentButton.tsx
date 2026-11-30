import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { ExternalLink, Loader2, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  AttachmentPolicyDenied, getIssueAttachmentRepository, getIssueAttachmentTarget,
  uploadIssueAttachment, uploadIssueAttachmentToRepository, validateAttachment,
} from '@/lib/issueAttachments';
import { getToken } from '@/services/github';
import { toast } from 'sonner';
import i18n from '@/i18n';

interface IssueAttachmentButtonProps {
  owner: string;
  repo: string;
  subjectId?: string;
  webUrl: string;
  disabled?: boolean;
  onInsert: (markdown: string) => void;
  onUploadingChange: (busy: boolean) => void;
}

type RepositoryTarget = NonNullable<Awaited<ReturnType<typeof getIssueAttachmentRepository>>>;

export default function IssueAttachmentButton({
  owner, repo, subjectId, webUrl, disabled, onInsert, onUploadingChange,
}: IssueAttachmentButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [repositoryFallback, setRepositoryFallback] = useState<{
    files: File[]; token: string; target: RepositoryTarget;
  } | null>(null);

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
    if (accepted.length > 0) await uploadFiles(accepted, token);
  };

  const uploadFiles = async (accepted: File[], token: string, repository?: RepositoryTarget) => {
    if (disabled || uploadRef.current || token !== getToken()) return;
    const controller = new AbortController();
    const { signal } = controller;
    uploadRef.current = controller;
    setBusy(true);
    onUploadingChange(true);
    let uploaded = 0;
    let failed = 0;
    try {
      const upload = repository
        ? (file: File) => uploadIssueAttachmentToRepository({ file, token, signal, target: repository })
        : await getIssueAttachmentTarget(owner, repo, subjectId).then(target =>
          (file: File) => uploadIssueAttachment({ file, target, token, signal }));
      for (let i = 0; i < accepted.length; i += 1) {
        if (signal.aborted || token !== getToken()) return;
        const file = accepted[i];
        setProgress({ current: i + 1, total: accepted.length });
        try {
          const markdown = await upload(file);
          if (signal.aborted || token !== getToken()) return;
          onInsert(markdown);
          uploaded += 1;
        } catch (error) {
          if (signal.aborted || token !== getToken()) return;
          if (error instanceof AttachmentPolicyDenied) {
            const target = await getIssueAttachmentRepository(owner, repo).catch(() => null);
            if (signal.aborted || token !== getToken()) return;
            if (target) {
              setRepositoryFallback({ files: accepted.slice(i), token, target });
            } else {
              toast.error(error.message, {
                action: <a href={webUrl} target="_blank" rel="noopener noreferrer">{i18n.t('在 GitHub 网页上传附件')}</a>,
              });
            }
            return;
          }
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
    <div className="flex items-center gap-1.5">
      <input ref={inputRef} type="file" multiple className="hidden" onChange={handleChange} />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 text-xs border border-border text-muted-foreground hover:bg-secondary gap-1 shrink-0"
        disabled={busy || disabled || !owner || !repo}
        onClick={() => inputRef.current?.click()}
        title={i18n.t('直接上传附件到 GitHub')}
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Paperclip className="w-3.5 h-3.5" />}
        {label}
      </Button>
      <Button asChild variant="ghost" size="sm" className="h-8 w-8 p-0 text-muted-foreground">
        <a href={webUrl} target="_blank" rel="noopener noreferrer"
          aria-label={i18n.t('在 GitHub 网页上传附件')} title={i18n.t('在 GitHub 网页上传附件')}>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </Button>
      <AlertDialog open={repositoryFallback !== null} onOpenChange={(open) => { if (!open) setRepositoryFallback(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{i18n.t('改为上传到仓库？')}</AlertDialogTitle>
            <AlertDialogDescription>
              {i18n.t('GitHub 拒绝了直传。改用仓库上传会提交文件到 {{branch}} 分支的 githubm-assets/issues/，单文件最多 8 MB。', {
                branch: repositoryFallback?.target.branch,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{i18n.t('取消')}</AlertDialogCancel>
            <Button asChild variant="outline">
              <a href={webUrl} target="_blank" rel="noopener noreferrer" onClick={() => setRepositoryFallback(null)}>
                {i18n.t('在 GitHub 网页上传附件')}
              </a>
            </Button>
            <AlertDialogAction onClick={() => {
              if (repositoryFallback) {
                const { files, token, target } = repositoryFallback;
                void uploadFiles(files, token, target);
              }
            }}>
              {i18n.t('提交附件到仓库')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
