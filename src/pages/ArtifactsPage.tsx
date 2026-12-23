// 仓库产物查看与下载（Releases + Actions Artifacts）

import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  Package,
  Download,
  Trash2,
  Tag,
  Clock,
  AlertCircle,
  ExternalLink,
  RefreshCw,
  Zap,
  Archive,
  Loader2,
  Upload,
  Share2,
} from 'lucide-react';
import MarkdownRenderer from '@/components/common/MarkdownRenderer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  getReleases,
  getRepo,
  getRepoArtifacts,
  createRelease,
  deleteArtifact,
  deleteRelease,
  getToken,
  invalidateCache,
  formatRelativeTime,
  type GitHubRelease,
  type GitHubArtifact,
  type GitHubReleaseAsset,
} from '@/services/github';
import { toast } from 'sonner';
import { downloadGithubFile, downloadReleaseAsset } from '@/lib/githubDownload';
import { copyToClipboard } from '@/lib/utils';
import i18n from "@/i18n";
import { useAuth } from "@/contexts/AuthContext";
import { isRepoOwner } from "@/lib/repoPermissions";
import { getAssetIcon } from '@/lib/assetIcon';
import {
  RELEASE_UPLOAD_RESULT_EVENT,
  buildReleaseAssetUploadUrl,
  getReleaseUploadBridge,
  uploadLocalFileToRelease,
  type ReleaseUploadResultDetail,
} from '@/lib/releaseUpload';

interface ReleasePublishResultDetail {
  success: boolean;
  message: string;
  assetName: string;
  browserDownloadUrl?: string;
}

const CARD_ACTION_BUTTON_CLASS = 'h-8 px-2 text-xs gap-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

async function downloadWithAuth(asset: { url: string; browser_download_url: string; name: string }, publicRelease = false): Promise<void> {
  const token = getToken();
  if (!token) {
    toast.error(i18n.t('请先登录后再下载'));
    return;
  }
  try {
    if (asset.url === asset.browser_download_url) {
      await downloadGithubFile(asset.url, asset.name, token, { allowProxy: false });
    } else {
      await downloadReleaseAsset(asset, token, publicRelease);
    }
    toast.success(`开始下载 ${asset.name}`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : i18n.t('下载失败'));
  }
}

function AssetItem({ asset, publicRelease }: { asset: GitHubReleaseAsset; publicRelease: boolean }) {
  const [downloading, setDownloading] = useState(false);
  const { Icon: AssetIcon, color: assetIconColor, label: assetIconLabel } = getAssetIcon(asset.name);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadWithAuth(asset, publicRelease);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="px-4 py-2.5 hover:bg-secondary/30 transition-colors">
      <div className="flex items-center gap-2 min-w-0">
        <span className="shrink-0 flex items-center" title={assetIconLabel} aria-label={assetIconLabel} role="img">
          <AssetIcon className={`w-4 h-4 ${assetIconColor}`} />
        </span>
        <p className="text-sm text-foreground font-mono break-all min-w-0 leading-snug" title={`${assetIconLabel} · ${asset.name}`}>{asset.name}</p>
      </div>
      <div className="flex items-center justify-between gap-3 mt-1.5 pl-6">
        <div className="flex items-center gap-2 text-xs text-muted-foreground min-w-0 flex-wrap">
          <span>{formatBytes(asset.size)}</span>
          <span>·</span>
          <span className="flex items-center gap-1">
            <Download className="w-3 h-3" />
            {i18n.t('下载量')} {asset.download_count}
          </span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className={CARD_ACTION_BUTTON_CLASS}
          onClick={handleDownload}
          disabled={downloading}
        >
          {downloading
            ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />{i18n.t('下载中')}</>
            : <><Download className="w-3.5 h-3.5" />{i18n.t('下载')}</>
          }
        </Button>
      </div>
    </div>
  );
}

function ReleaseItem({
  release,
  onDelete,
  canManage,
  publicRepo,
}: {
  release: GitHubRelease;
  onDelete: (id: number) => void;
  canManage: boolean;
  publicRepo: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [dlZip, setDlZip] = useState(false);
  const [dlTar, setDlTar] = useState(false);
  const totalSize = release.assets.reduce((sum, a) => sum + a.size, 0);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setNotesOpen(false);
  };

  const handleShare = async () => {
    try {
      await copyToClipboard(release.html_url);
      toast.success(i18n.t('已复制 Release 产物链接'));
    } catch {
      toast.error(i18n.t('复制链接失败'));
    }
  };
  return (
    <Collapsible open={open} onOpenChange={handleOpenChange}>
      <CollapsibleTrigger asChild>
        <button className="w-full flex items-start gap-3 px-4 py-3 hover:bg-secondary/50 transition-colors text-left group">
          <Tag className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <span className="flex-1 min-w-0 block">
            <span className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-foreground font-mono">{release.tag_name}</span>
              {release.name && release.name !== release.tag_name && (
                <span className="text-sm text-muted-foreground break-all min-w-0">{release.name}</span>
              )}
              {release.draft && <Badge variant="outline" className="text-xs text-muted-foreground border-border">{i18n.t('草稿')}</Badge>}
              {release.prerelease && <Badge className="bg-warning/10 text-warning border-warning/30 text-xs">{i18n.t('预发布')}</Badge>}
            </span>
            <span className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatRelativeTime(release.published_at || release.created_at)}</span>
              <span>{release.assets.length} {i18n.t('个产物 ·')}{formatBytes(totalSize)}</span>
            </span>
          </span>
        </button>
      </CollapsibleTrigger>
      <div className="flex items-center justify-end gap-2 px-3 py-2 border-t border-border bg-secondary/20">
        <Button
          variant="ghost"
          size="sm"
          className={CARD_ACTION_BUTTON_CLASS}
          onClick={handleShare}
          title={i18n.t('复制产物链接')}
        >
          <Share2 className="w-3.5 h-3.5" />{i18n.t('分享')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={`${CARD_ACTION_BUTTON_CLASS} hover:text-destructive hover:bg-destructive/10 ${canManage ? '' : 'hidden'}`}
          onClick={() => onDelete(release.id)}
          title={i18n.t('删除 Release')}
        >
          <Trash2 className="w-3.5 h-3.5" />{i18n.t('删除')}
        </Button>
      </div>
      <CollapsibleContent>
        <div className="border-t border-border bg-secondary/10">
          {release.body && (
            <Collapsible open={notesOpen} onOpenChange={setNotesOpen}>
              <CollapsibleTrigger className="w-full flex items-center justify-between gap-3 px-4 py-2.5 border-b border-border/50 hover:bg-secondary/30 transition-colors text-left">
                <span className="text-xs font-medium text-muted-foreground">{i18n.t('发布说明')}</span>
                <span className="flex items-center gap-1 text-[11px] text-muted-foreground shrink-0">
                  {notesOpen ? i18n.t('收起') : i18n.t('展开')}
                  <ChevronRight className={`w-3.5 h-3.5 transition-transform ${notesOpen ? 'rotate-90' : ''}`} />
                </span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="px-4 py-3 border-b border-border/50">
                  <div className="text-sm text-foreground max-h-72 overflow-y-auto rounded-md bg-background/60 border border-border/50 p-3">
                    <MarkdownRenderer content={release.body} className="markdown-compact" />
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
          {/* 源码下载按钮（zipball / tarball 均为 api.github.com 接口，需携带 token） */}
          <div className="flex gap-2 px-4 py-2.5 border-b border-border/50 flex-wrap">
            {release.zipball_url && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={dlZip}
                onClick={async () => {
                  setDlZip(true);
                  await downloadWithAuth({
                    url: release.zipball_url!,
                    browser_download_url: release.zipball_url!,
                    name: `${release.tag_name}-source.zip`
                  });
                  setDlZip(false);
                }}
              >
                {dlZip
                  ? <><Loader2 className="w-3 h-3 mr-1.5 animate-spin" />{i18n.t('下载中')}</>
                  : <><Archive className="w-3 h-3 mr-1.5" />Source code (.zip)</>
                }
              </Button>
            )}
            {release.tarball_url && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={dlTar}
                onClick={async () => {
                  setDlTar(true);
                  await downloadWithAuth({
                    url: release.tarball_url!,
                    browser_download_url: release.tarball_url!,
                    name: `${release.tag_name}-source.tar.gz`
                  });
                  setDlTar(false);
                }}
              >
                {dlTar
                  ? <><Loader2 className="w-3 h-3 mr-1.5 animate-spin" />{i18n.t('下载中')}</>
                  : <><Archive className="w-3 h-3 mr-1.5" />Source code (.tar.gz)</>
                }
              </Button>
            )}
          </div>
          {release.assets.length === 0 ? (
            <div className="py-6 text-center text-sm text-muted-foreground">{i18n.t('此版本没有产物文件')}</div>
          ) : (
            <div className="divide-y divide-border/50">
              {release.assets.map((asset) => <AssetItem key={asset.id} asset={asset} publicRelease={publicRepo && !release.draft} />)}
            </div>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Actions Artifact 下载按钮
 *
 * archive_download_url 必须携带 Authorization 才能访问，GitHub 会 302 重定向到
 * 带 SAS 签名的预签名 URL（签名内嵌，重定向后无需 Authorization）。
 *
 * Android WebView：原生层直接携带 token 下载。
 * 浏览器：fetch 携带 token 跟随 302 到预签名 URL，读取 blob 后触发下载
 *         （已脱离 Supabase Edge Function get-artifact-url）。
 */
function ArtifactDownloadButton({ art }: { art: GitHubArtifact }) {
  const [downloading, setDownloading] = useState(false);

  const handleDownload = async () => {
    const token = getToken();
    if (!token) {
      toast.error(i18n.t('请先登录后再下载'));
      return;
    }

    setDownloading(true);
    try {
      await downloadGithubFile(art.archive_download_url, `${art.name}.zip`, token, { allowProxy: false });
      toast.success(`开始下载 ${art.name}.zip`);
    } catch (err) {
      const msg = err instanceof Error && err.message.includes('CORS')
        ? i18n.t('跨域下载被拦截，请检查网络后重试')
        : err instanceof Error ? err.message : i18n.t('未知错误');
      toast.error(`下载失败：${msg}`);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Button
      variant="ghost"
      size="sm"
      className={CARD_ACTION_BUTTON_CLASS}
      disabled={downloading}
      onClick={handleDownload}
    >
      {downloading
        ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />{i18n.t('获取中')}</>
        : <><Download className="w-3.5 h-3.5" />{i18n.t('下载')}</>
      }
    </Button>
  );
}

function ReleaseUploadDialog({
  releases,
  owner,
  repo,
  onClose,
  onUploaded,
  onReload,
}: {
  releases: GitHubRelease[];
  owner: string;
  repo: string;
  onClose: () => void;
  onUploaded: () => void;
  onReload: () => void;
}) {
  const [mode, setMode] = useState<'existing' | 'new'>(releases.length > 0 ? 'existing' : 'new');
  const [releaseId, setReleaseId] = useState(String(releases[0]?.id ?? ''));
  const [newReleaseTag, setNewReleaseTag] = useState('');
  const [newReleaseName, setNewReleaseName] = useState('');
  const [newReleaseBody, setNewReleaseBody] = useState('');
  const [newReleaseDraft, setNewReleaseDraft] = useState(false);
  const [newReleasePrerelease, setNewReleasePrerelease] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [assetName, setAssetName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const bridge = getReleaseUploadBridge();
  const selectedRelease = releases.find((item) => String(item.id) === releaseId) ?? null;
  const duplicateAsset = mode === 'existing'
    && !!selectedRelease?.assets.some((asset) => asset.name === (assetName.trim() || file?.name || ''));

  useEffect(() => {
    const handleResult = (event: Event) => {
      const detail = (event as CustomEvent<ReleaseUploadResultDetail>).detail;
      if (!detail) return;
      setUploading(false);
      if (detail.success) {
        toast.success(`${i18n.t('已上传到 Release：')}${detail.assetName}`);
        onUploaded();
      } else {
        toast.error(`${i18n.t('上传失败：')}${detail.message}`);
      }
    };
    window.addEventListener(RELEASE_UPLOAD_RESULT_EVENT, handleResult);
    return () => window.removeEventListener(RELEASE_UPLOAD_RESULT_EVENT, handleResult);
  }, [onUploaded]);

  const handleUpload = async () => {
    if (!bridge) {
      toast.error(i18n.t('浏览器环境暂不支持直接上传，请在 Android App 内操作'));
      return;
    }
    const token = getToken();
    if (!token) {
      toast.error(i18n.t('请先登录后再上传'));
      return;
    }
    if (mode === 'existing' && !releaseId) {
      toast.error(i18n.t('请选择目标 Release'));
      return;
    }
    if (mode === 'new' && !newReleaseTag.trim()) {
      toast.error(i18n.t('请填写新 Release 的 Tag'));
      return;
    }
    if (!file) {
      toast.error(i18n.t('请选择要上传的文件'));
      return;
    }
    const name = assetName.trim() || file.name;
    if (duplicateAsset) {
      toast.error(i18n.t('目标 Release 已存在同名 Asset，请修改名称'));
      return;
    }
    setUploading(true);
    setProgress(0);
    try {
      let targetId = Number(releaseId);
      if (mode === 'new') {
        const created = await createRelease(owner, repo, {
          tag_name: newReleaseTag.trim(),
          name: newReleaseName.trim() || newReleaseTag.trim(),
          body: newReleaseBody.trim(),
          draft: newReleaseDraft,
          prerelease: newReleasePrerelease,
        });
        targetId = created.id;
        // 已创建 Release：后续重试改为针对这个 Release，避免重复创建
        setMode('existing');
        setReleaseId(String(created.id));
        onReload();
      }
      if (!Number.isFinite(targetId) || targetId <= 0) {
        throw new Error(i18n.t('目标 Release 无效'));
      }
      await uploadLocalFileToRelease({
        bridge,
        file,
        token,
        uploadUrl: buildReleaseAssetUploadUrl(owner, repo, targetId, name),
        onProgress: setProgress,
      });
    } catch (err) {
      setUploading(false);
      toast.error(err instanceof Error ? err.message : i18n.t('上传失败'));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !uploading) onClose(); }}>
      <DialogContent className="max-w-[calc(100%-1.5rem)] md:max-w-lg bg-card border-border max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2 text-balance">
            <Upload className="w-4 h-4 text-primary shrink-0" />
            {i18n.t('上传产物到 Release')}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {i18n.t('选择本地文件上传为 Release Asset，可新建 Release 并设置版本号')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('existing')}
              className={`rounded-lg border px-3 py-2 text-sm transition-colors ${mode === 'existing' ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-secondary/40 text-muted-foreground hover:bg-secondary'}`}
            >
              {i18n.t('现有 Release')}
            </button>
            <button
              type="button"
              onClick={() => setMode('new')}
              className={`rounded-lg border px-3 py-2 text-sm transition-colors ${mode === 'new' ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-secondary/40 text-muted-foreground hover:bg-secondary'}`}
            >
              {i18n.t('新建 Release')}
            </button>
          </div>

          {mode === 'existing' ? (
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">{i18n.t('目标 Release')}</Label>
              {releases.length > 0 ? (
                <Select value={releaseId} onValueChange={setReleaseId} disabled={uploading}>
                  <SelectTrigger className="bg-secondary border-border text-foreground h-9 text-sm">
                    <SelectValue placeholder={i18n.t('选择 Release')} />
                  </SelectTrigger>
                  <SelectContent className="bg-popover border-border">
                    {releases.map((item) => (
                      <SelectItem key={item.id} value={String(item.id)} className="text-sm">
                        {item.tag_name}{item.name && item.name !== item.tag_name ? ` · ${item.name}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="text-xs text-muted-foreground py-1">{i18n.t('暂无可用 Release，请切换到「新建 Release」')}</p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">{i18n.t('版本号 (Tag)')}</Label>
                <Input
                  value={newReleaseTag}
                  onChange={(e) => setNewReleaseTag(e.target.value)}
                  placeholder="v1.0.0"
                  className="bg-secondary border-border h-9 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">{i18n.t('Release 名称')}</Label>
                <Input
                  value={newReleaseName}
                  onChange={(e) => setNewReleaseName(e.target.value)}
                  className="bg-secondary border-border h-9 text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">{i18n.t('发布说明')}</Label>
                <textarea
                  value={newReleaseBody}
                  onChange={(e) => setNewReleaseBody(e.target.value)}
                  rows={3}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2 text-sm text-foreground resize-none outline-none"
                />
              </div>
              <div className="flex items-center gap-4 text-xs text-muted-foreground">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <Checkbox checked={newReleaseDraft} onCheckedChange={(v) => setNewReleaseDraft(v === true)} />
                  {i18n.t('草稿')}
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <Checkbox checked={newReleasePrerelease} onCheckedChange={(v) => setNewReleasePrerelease(v === true)} />
                  {i18n.t('预发布')}
                </label>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">{i18n.t('选择本地文件')}</Label>
            <Input
              type="file"
              disabled={uploading}
              onChange={(e) => {
                const next = e.target.files?.[0] ?? null;
                setFile(next);
                setAssetName((current) => current.trim() || next?.name || '');
              }}
              className="bg-secondary border-border h-9 text-sm file:mr-2 file:text-foreground file:border-0 file:bg-transparent file:text-xs"
            />
            {file && (
              <p className="text-[11px] text-muted-foreground">{formatBytes(file.size)}</p>
            )}
          </div>

          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">{i18n.t('Release Asset 名称')}</Label>
            <Input
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              placeholder={file?.name || ''}
              disabled={uploading}
              className="bg-secondary border-border h-9 text-sm font-mono"
            />
            {duplicateAsset && (
              <p className="text-[11px] text-warning">{i18n.t('目标 Release 已存在同名 Asset，请修改名称')}</p>
            )}
          </div>

          {uploading && (
            <div className="space-y-1">
              <div className="h-1.5 w-full rounded bg-secondary overflow-hidden">
                <div className="h-full bg-primary transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
              <p className="text-[11px] text-muted-foreground">{i18n.t('正在上传...')}</p>
            </div>
          )}

          {!bridge && (
            <p className="text-[11px] text-warning">
              {i18n.t('浏览器环境暂不支持直接上传，请在 Android App 内操作')}
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sticky bottom-0 -mx-6 -mb-6 px-6 pb-4 pt-3 border-t border-border bg-card">
          <Button
            variant="ghost"
            className="border border-border text-muted-foreground hover:bg-secondary"
            onClick={onClose}
            disabled={uploading}
          >
            {i18n.t('取消')}
          </Button>
          <Button
            className="gap-1.5"
            onClick={handleUpload}
            disabled={
              uploading
              || !bridge
              || !file
              || duplicateAsset
              || (mode === 'existing' ? !releaseId : !newReleaseTag.trim())
            }
          >
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {uploading ? i18n.t('上传中...') : i18n.t('上传到 Release')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ArtifactsPage() {
  const { owner, repo } = useParams<{ owner: string; repo: string }>();
  const { user } = useAuth();
  const canManage = isRepoOwner(owner, user?.login);
  const navigate = useNavigate();
  const [publicRepoKey, setPublicRepoKey] = useState<string | null>(null);
  const [releases, setReleases] = useState<GitHubRelease[]>([]);
  const [artifacts, setArtifacts] = useState<GitHubArtifact[]>([]);
  const [loadingReleases, setLoadingReleases] = useState(true);
  const [loadingArtifacts, setLoadingArtifacts] = useState(false);
  const [activeTab, setActiveTab] = useState<'releases' | 'artifacts'>('releases');
  const [hasMoreReleases, setHasMoreReleases] = useState(false);
  const [releasePage, setReleasePage] = useState(1);
  const [deleteRelTarget, setDeleteRelTarget] = useState<number | null>(null);
  const [deleteArtTarget, setDeleteArtTarget] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [publishTarget, setPublishTarget] = useState<GitHubArtifact | null>(null);
  const [publishMode, setPublishMode] = useState<'existing' | 'new'>('existing');
  const [selectedReleaseId, setSelectedReleaseId] = useState('');
  const [newReleaseTag, setNewReleaseTag] = useState('');
  const [newReleaseName, setNewReleaseName] = useState('');
  const [newReleaseBody, setNewReleaseBody] = useState('');
  const [newReleaseDraft, setNewReleaseDraft] = useState(false);
  const [newReleasePrerelease, setNewReleasePrerelease] = useState(false);
  const [publishAssetName, setPublishAssetName] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  const loadReleases = useCallback(async (page = 1, append = false) => {
    if (!owner || !repo) return;
    if (page === 1) setLoadingReleases(true);
    try {
      const data = await getReleases(owner, repo, { per_page: 20, page });
      if (append) setReleases((prev) => [...prev, ...data]);
      else setReleases(data);
      setHasMoreReleases(data.length === 20);
      setReleasePage(page);
    } catch (err) {
      toast.error(i18n.t('加载 Release 列表失败'));
      console.error(err);
    } finally {
      setLoadingReleases(false);
    }
  }, [owner, repo]);

  const loadArtifacts = useCallback(async () => {
    if (!owner || !repo) return;
    setLoadingArtifacts(true);
    try {
      const data = await getRepoArtifacts(owner, repo, { per_page: 30 });
      setArtifacts(Array.isArray(data.artifacts) ? data.artifacts : []);
    } catch (err) {
      toast.error(i18n.t('加载 Artifacts 失败'));
      console.error(err);
    } finally {
      setLoadingArtifacts(false);
    }
  }, [owner, repo]);

  const nativePublishAvailable = typeof (window as unknown as {
    AndroidBridge?: { publishArtifactToRelease?: (...args: string[]) => void };
  }).AndroidBridge?.publishArtifactToRelease === 'function';
  const selectedRelease = releases.find((release) => String(release.id) === selectedReleaseId);
  const duplicateAsset = !!selectedRelease?.assets?.some((asset) => asset.name === publishAssetName.trim());

  const openPublishDialog = (artifact: GitHubArtifact) => {
    const latest = releases[0];
    setPublishTarget(artifact);
    setPublishAssetName(`${artifact.name}.zip`);
    setPublishMode(latest ? 'existing' : 'new');
    setSelectedReleaseId(latest ? String(latest.id) : '');
    setNewReleaseTag(`artifact-${artifact.id}`);
    setNewReleaseName(artifact.name);
    setNewReleaseBody(`由 Actions Artifact ${artifact.name} 发布`);
    setNewReleaseDraft(false);
    setNewReleasePrerelease(false);
    setPublishing(false);
  };

  const handlePublishArtifact = async () => {
    if (!owner || !repo || !publishTarget) return;
    const token = getToken();
    if (!token) {
      toast.error(i18n.t('请先登录后再发布'));
      return;
    }
    const bridge = (window as unknown as {
      AndroidBridge?: { publishArtifactToRelease?: (...args: string[]) => void };
    }).AndroidBridge?.publishArtifactToRelease;
    if (typeof bridge !== 'function') {
      toast.error(i18n.t('浏览器环境暂不支持一键发布，请在 Android App 内操作'));
      return;
    }
    const assetName = publishAssetName.trim();
    if (!assetName) {
      toast.error(i18n.t('请填写 Release Asset 名称'));
      return;
    }
    if (publishMode === 'existing' && !selectedReleaseId) {
      toast.error(i18n.t('请选择目标 Release'));
      return;
    }
    if (publishMode === 'new' && !newReleaseTag.trim()) {
      toast.error(i18n.t('请填写新 Release 的 Tag'));
      return;
    }
    setPublishing(true);
    try {
      let releaseId = Number(selectedReleaseId);
      if (publishMode === 'new') {
        const release = await createRelease(owner, repo, {
          tag_name: newReleaseTag.trim(),
          name: newReleaseName.trim() || newReleaseTag.trim(),
          body: newReleaseBody.trim(),
          draft: newReleaseDraft,
          prerelease: newReleasePrerelease,
        });
        releaseId = release.id;
      }
      if (!Number.isFinite(releaseId) || releaseId <= 0) {
        throw new Error(i18n.t('目标 Release 无效'));
      }
      const uploadUrl = `https://uploads.github.com/repos/${owner}/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(assetName)}`;
      bridge(uploadUrl, publishTarget.archive_download_url, assetName, token);
      toast.info(i18n.t('正在下载并发布 Artifact...'));
    } catch (err) {
      setPublishing(false);
      toast.error(err instanceof Error ? err.message : i18n.t('创建 Release 失败'));
    }
  };

  useEffect(() => {
    const handleResult = (event: Event) => {
      const detail = (event as CustomEvent<ReleasePublishResultDetail>).detail;
      if (!detail) return;
      setPublishing(false);
      if (detail.success) {
        toast.success(`${i18n.t('已发布到 Release：')}${detail.assetName}`);
        setPublishTarget(null);
        setActiveTab('releases');
        if (owner && repo) invalidateCache(`/repos/${owner}/${repo}/releases`);
        void loadReleases(1);
      } else {
        toast.error(`${i18n.t('发布失败：')}${detail.message}`);
      }
    };
    window.addEventListener('releaseAssetPublishResult', handleResult);
    return () => window.removeEventListener('releaseAssetPublishResult', handleResult);
  }, [loadReleases, owner, repo]);

  const handleReleaseUploaded = useCallback(() => {
    setUploadOpen(false);
    if (owner && repo) {
      invalidateCache(`/repos/${owner}/${repo}/releases`);
      void loadReleases(1);
    }
  }, [loadReleases, owner, repo]);

  useEffect(() => { loadReleases(1); }, [loadReleases]);
  useEffect(() => {
    if (!owner || !repo) return;
    let active = true;
    void getRepo(owner, repo).then(data => {
      if (active) setPublicRepoKey(data.visibility === 'public' && !data.private ? `${owner}/${repo}` : null);
    }).catch(() => { if (active) setPublicRepoKey(null); });
    return () => { active = false; };
  }, [owner, repo]);

  const handleDeleteRelease = async () => {
    if (!deleteRelTarget || !owner || !repo) return;
    setDeleting(true);
    try {
      await deleteRelease(owner, repo, deleteRelTarget);
      setReleases((prev) => prev.filter((r) => r.id !== deleteRelTarget));
      toast.success(i18n.t('Release 已删除'));
      setDeleteRelTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : i18n.t('删除失败'));
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteArtifact = async () => {
    if (!deleteArtTarget || !owner || !repo) return;
    setDeleting(true);
    try {
      await deleteArtifact(owner, repo, deleteArtTarget);
      setArtifacts((prev) => prev.filter((a) => a.id !== deleteArtTarget));
      toast.success(i18n.t('Artifact 已删除'));
      setDeleteArtTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : i18n.t('删除失败'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-4xl mx-auto">
      {/* 面包屑 */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground flex-wrap">
        <button type="button" className="hover:text-accent" onClick={() => navigate('/repos')}>{i18n.t('仓库')}</button>
        <ChevronRight className="w-3 h-3" />
        <button type="button" className="hover:text-accent" onClick={() => navigate(`/repos/${owner}/${repo}`)}>{owner}/{repo}</button>
        <ChevronRight className="w-3 h-3" />
        <span className="text-foreground">{i18n.t('产物')}</span>
      </div>

      <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
        <Package className="w-5 h-5 text-primary" />
        {i18n.t('仓库产物')}</h1>

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          const next = value as 'releases' | 'artifacts';
          setActiveTab(next);
          if (next === 'artifacts' && artifacts.length === 0 && !loadingArtifacts) {
            void loadArtifacts();
          }
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <TabsList className="bg-secondary border border-border shrink-0">
            <TabsTrigger value="releases" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground gap-1.5">
              <Tag className="w-3.5 h-3.5" />Releases
            </TabsTrigger>
            <TabsTrigger value="artifacts" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground gap-1.5">
              <Zap className="w-3.5 h-3.5" />Artifacts
            </TabsTrigger>
          </TabsList>
          <div className="flex items-center gap-2 shrink-0">
            {canManage && (
              <Button
                variant="ghost"
                size="sm"
                className="border border-border text-muted-foreground hover:bg-secondary h-8 w-8 p-0"
                onClick={() => setUploadOpen(true)}
                title={i18n.t('上传产物到 Release')}
                aria-label={i18n.t('上传产物到 Release')}
              >
                <Upload className="w-3.5 h-3.5" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="border border-border text-muted-foreground hover:bg-secondary h-8 w-8 p-0"
              onClick={() => {
                if (activeTab === 'releases') void loadReleases(1);
                else void loadArtifacts();
              }}
              disabled={activeTab === 'releases' ? loadingReleases : loadingArtifacts}
              title={i18n.t('刷新')}
              aria-label={i18n.t('刷新')}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${(activeTab === 'releases' ? loadingReleases : loadingArtifacts) ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>

        {/* Releases */}
        <TabsContent value="releases" className="mt-4">
          {loadingReleases && releases.length === 0 ? (
            <div className="space-y-2">
              {[1, 2, 3].map(i => (
                <div key={i} className="bg-card border border-border rounded-xl p-4 flex gap-3">
                  <Skeleton className="w-8 h-8 rounded bg-muted shrink-0" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-1/3 bg-muted" />
                    <Skeleton className="h-3 w-1/4 bg-muted" />
                  </div>
                </div>
              ))}
            </div>
          ) : releases.length === 0 ? (
            <div className="bg-card border border-border rounded-xl py-16 text-center">
              <Tag className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
              <p className="text-foreground font-medium">{i18n.t('暂无 Release')}</p>
              <p className="text-sm text-muted-foreground mt-1">{i18n.t('创建 Release 后可在此查看和下载产物')}</p>
              <a href={`https://github.com/${owner}/${repo}/releases/new`} target="_blank" rel="noopener noreferrer" className="mt-4 inline-block">
                <Button className="bg-primary text-primary-foreground hover:bg-primary/90 mt-3">
                  <ExternalLink className="w-4 h-4 mr-2" />{i18n.t('在 GitHub 创建 Release')}</Button>
              </a>
            </div>
          ) : (
            <div className="space-y-2">
              {releases.map((rel) => (
                <div key={rel.id} className="bg-card border border-border rounded-xl overflow-hidden">
                  <ReleaseItem release={rel} onDelete={setDeleteRelTarget} canManage={canManage} publicRepo={publicRepoKey === `${owner}/${repo}`} />
                </div>
              ))}
            </div>
          )}
          {hasMoreReleases && !loadingReleases && (
            <Button variant="ghost" className="w-full mt-3 border border-border text-muted-foreground hover:bg-secondary" onClick={() => loadReleases(releasePage + 1, true)}>
              {i18n.t('加载更多')}</Button>
          )}
        </TabsContent>

        {/* Actions Artifacts */}
        <TabsContent value="artifacts" className="mt-4">
          {loadingArtifacts && artifacts.length === 0 ? (
            <div className="space-y-2">
              {[1, 2, 3, 4].map(i => (
                <div key={i} className="bg-card border border-border rounded-xl p-4 flex gap-3">
                  <Skeleton className="w-8 h-8 rounded bg-muted shrink-0" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-1/3 bg-muted" />
                    <Skeleton className="h-3 w-1/4 bg-muted" />
                  </div>
                </div>
              ))}
            </div>
          ) : artifacts.length === 0 ? (
            <div className="bg-card border border-border rounded-xl py-16 text-center">
              <AlertCircle className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
              <p className="text-foreground font-medium">{i18n.t('暂无 Artifacts')}</p>
              <p className="text-sm text-muted-foreground mt-1 text-pretty max-w-xs mx-auto">
                {i18n.t('Actions Artifacts 是工作流运行后上传的产物文件，会在一段时间后自动过期。')}</p>
            </div>
          ) : (
            <div className="space-y-2">
              {artifacts.map((art) => {
                const artIcon = getAssetIcon(art.name);
                const ArtIcon = artIcon.Icon;
                return (
                  <div key={art.id} className="bg-card border border-border rounded-xl overflow-hidden">
                    <div className="px-4 pt-3 pb-2.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <ArtIcon className={`w-4 h-4 shrink-0 ${artIcon.color}`} aria-label={artIcon.label} role="img" />
                        <span className="text-sm font-mono text-foreground break-all min-w-0" title={`${artIcon.label} · ${art.name}`}>{art.name}</span>
                        {art.expired && <Badge variant="outline" className="text-xs text-muted-foreground border-border">{i18n.t('已过期')}</Badge>}
                      </div>
                      <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground flex-wrap pl-6">
                        <span>{formatBytes(art.size_in_bytes)}</span>
                        <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatRelativeTime(art.created_at)}</span>
                        {art.expires_at && !art.expired && (
                          <span>{i18n.t('过期：')}{formatRelativeTime(art.expires_at)}</span>
                        )}
                        {art.workflow_run && (
                          <span>{i18n.t('分支：')}<code className="font-mono">{art.workflow_run.head_branch}</code></span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 px-3 py-2 border-t border-border bg-secondary/20">
                      {!art.expired && (
                        <ArtifactDownloadButton art={art} />
                      )}
                      {canManage && !art.expired && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className={CARD_ACTION_BUTTON_CLASS}
                          onClick={() => openPublishDialog(art)}
                          title={i18n.t('发布到 Release')}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          {i18n.t('发布')}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className={`${CARD_ACTION_BUTTON_CLASS} hover:text-destructive hover:bg-destructive/10 ${canManage ? '' : 'hidden'}`}
                        onClick={() => setDeleteArtTarget(art.id)}
                        title={i18n.t('删除')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {i18n.t('删除')}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Dialog
        open={!!publishTarget}
        onOpenChange={(open) => { if (!open && !publishing) setPublishTarget(null); }}
      >
        <DialogContent className="max-w-[calc(100%-1.5rem)] md:max-w-lg bg-card border-border max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-foreground flex items-center gap-2 text-balance">
              <Upload className="w-4 h-4 text-primary shrink-0" />
              {i18n.t('发布 Artifact 到 Release')}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {publishTarget?.name}{publishTarget ? ` · ${formatBytes(publishTarget.size_in_bytes)}` : ''}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPublishMode('existing')}
                className={`rounded-lg border px-3 py-2 text-sm transition-colors ${publishMode === 'existing' ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-secondary/40 text-muted-foreground hover:bg-secondary'}`}
              >
                {i18n.t('现有 Release')}
              </button>
              <button
                type="button"
                onClick={() => setPublishMode('new')}
                className={`rounded-lg border px-3 py-2 text-sm transition-colors ${publishMode === 'new' ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-secondary/40 text-muted-foreground hover:bg-secondary'}`}
              >
                {i18n.t('新建 Release')}
              </button>
            </div>

            {publishMode === 'existing' ? (
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">{i18n.t('目标 Release')}</Label>
                {releases.length > 0 ? (
                  <Select value={selectedReleaseId} onValueChange={setSelectedReleaseId}>
                    <SelectTrigger className="bg-secondary border-border text-foreground h-9 text-sm">
                      <SelectValue placeholder={i18n.t('选择 Release')} />
                    </SelectTrigger>
                    <SelectContent className="bg-popover border-border">
                      {releases.map((release) => (
                        <SelectItem key={release.id} value={String(release.id)} className="text-sm">
                          {release.tag_name}{release.name ? ` · ${release.name}` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-xs text-muted-foreground py-1">{i18n.t('暂无可用 Release，请切换到「新建 Release」')}</p>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{i18n.t('Tag')}</Label>
                  <Input
                    value={newReleaseTag}
                    onChange={(e) => setNewReleaseTag(e.target.value)}
                    placeholder="v1.0.0"
                    className="bg-secondary border-border h-9 text-sm font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{i18n.t('Release 名称')}</Label>
                  <Input
                    value={newReleaseName}
                    onChange={(e) => setNewReleaseName(e.target.value)}
                    className="bg-secondary border-border h-9 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{i18n.t('发布说明')}</Label>
                  <textarea
                    value={newReleaseBody}
                    onChange={(e) => setNewReleaseBody(e.target.value)}
                    rows={3}
                    className="w-full rounded-lg border border-border bg-secondary px-3 py-2 text-sm text-foreground resize-none outline-none"
                  />
                </div>
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <Checkbox checked={newReleaseDraft} onCheckedChange={(v) => setNewReleaseDraft(v === true)} />
                    {i18n.t('草稿')}
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <Checkbox checked={newReleasePrerelease} onCheckedChange={(v) => setNewReleasePrerelease(v === true)} />
                    {i18n.t('预发布')}
                  </label>
                </div>
              </div>
            )}

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{i18n.t('Release Asset 名称')}</Label>
              <Input
                value={publishAssetName}
                onChange={(e) => setPublishAssetName(e.target.value)}
                className="bg-secondary border-border h-9 text-sm font-mono"
              />
              {duplicateAsset && (
                <p className="text-[11px] text-warning">{i18n.t('目标 Release 已存在同名 Asset，请修改名称')}</p>
              )}
            </div>

            {!nativePublishAvailable && (
              <p className="text-[11px] text-warning">
                {i18n.t('浏览器环境暂不支持一键上传，请在 Android App 内操作')}
              </p>
            )}
          </div>

          <DialogFooter className="gap-2 sticky bottom-0 -mx-6 -mb-6 px-6 pb-4 pt-3 border-t border-border bg-card">
            <Button
              variant="ghost"
              className="border border-border text-muted-foreground hover:bg-secondary"
              onClick={() => setPublishTarget(null)}
              disabled={publishing}
            >
              {i18n.t('取消')}
            </Button>
            <Button
              className="gap-1.5"
              onClick={handlePublishArtifact}
              disabled={
                publishing
                || !nativePublishAvailable
                || !publishAssetName.trim()
                || duplicateAsset
                || (publishMode === 'existing' ? !selectedReleaseId : !newReleaseTag.trim())
              }
            >
              {publishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              {publishing ? i18n.t('发布中...') : i18n.t('发布到 Release')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {uploadOpen && owner && repo && (
        <ReleaseUploadDialog
          releases={releases}
          owner={owner}
          repo={repo}
          onClose={() => setUploadOpen(false)}
          onUploaded={handleReleaseUploaded}
          onReload={() => {
            invalidateCache(`/repos/${owner}/${repo}/releases`);
            void loadReleases(1);
          }}
        />
      )}

      {/* 删除 Release 确认 */}
      <AlertDialog open={!!deleteRelTarget} onOpenChange={() => setDeleteRelTarget(null)}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">{i18n.t('确认删除 Release')}</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">{i18n.t('此操作不可撤销，该 Release 及所有关联产物文件将被永久删除。')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-border hover:bg-secondary">{i18n.t('取消')}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={handleDeleteRelease} disabled={deleting}>
              {deleting ? i18n.t('删除中...') : i18n.t('确认删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 删除 Artifact 确认 */}
      <AlertDialog open={!!deleteArtTarget} onOpenChange={() => setDeleteArtTarget(null)}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">{i18n.t('确认删除 Artifact')}</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">{i18n.t('此操作不可撤销，该 Artifact 文件将被永久删除。')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-border hover:bg-secondary">{i18n.t('取消')}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={handleDeleteArtifact} disabled={deleting}>
              {deleting ? i18n.t('删除中...') : i18n.t('确认删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
