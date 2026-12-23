// 手动上传本地文件到仓库 Release（产物）

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronRight, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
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
import { createRelease, getReleases, getToken, invalidateCache, type GitHubRelease } from '@/services/github';
import { toast } from 'sonner';
import i18n from '@/i18n';
import {
  RELEASE_UPLOAD_RESULT_EVENT,
  buildReleaseAssetUploadUrl,
  getReleaseUploadBridge,
  uploadLocalFileToRelease,
  type ReleaseUploadResultDetail,
} from '@/lib/releaseUpload';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export default function ReleaseUploadPage() {
  const { owner, repo } = useParams<{ owner: string; repo: string }>();
  const navigate = useNavigate();
  const [releases, setReleases] = useState<GitHubRelease[]>([]);
  const [loadingReleases, setLoadingReleases] = useState(true);
  const [mode, setMode] = useState<'existing' | 'new'>('new');
  const [releaseId, setReleaseId] = useState('');
  const [newReleaseTag, setNewReleaseTag] = useState('');
  const [newReleaseName, setNewReleaseName] = useState('');
  const [newReleaseBody, setNewReleaseBody] = useState('');
  const [newReleaseDraft, setNewReleaseDraft] = useState(false);
  const [newReleasePrerelease, setNewReleasePrerelease] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [assetName, setAssetName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const modeInitialized = useRef(false);
  const bridge = getReleaseUploadBridge();
  const selectedRelease = releases.find((item) => String(item.id) === releaseId) ?? null;
  const duplicateAsset = mode === 'existing'
    && !!selectedRelease?.assets.some((asset) => asset.name === (assetName.trim() || file?.name || ''));

  const loadReleases = useCallback(async () => {
    if (!owner || !repo) return;
    setLoadingReleases(true);
    try {
      const data = await getReleases(owner, repo, { per_page: 30, page: 1 });
      setReleases(data);
      setReleaseId((current) => current || String(data[0]?.id ?? ''));
      if (!modeInitialized.current) {
        modeInitialized.current = true;
        setMode(data.length > 0 ? 'existing' : 'new');
      }
    } catch (err) {
      toast.error(i18n.t('加载 Release 列表失败'));
      console.error(err);
    } finally {
      setLoadingReleases(false);
    }
  }, [owner, repo]);

  useEffect(() => { void loadReleases(); }, [loadReleases]);

  useEffect(() => {
    const handleResult = (event: Event) => {
      const detail = (event as CustomEvent<ReleaseUploadResultDetail>).detail;
      if (!detail) return;
      setUploading(false);
      if (detail.success) {
        toast.success(`${i18n.t('已上传到 Release：')}${detail.assetName}`);
        if (owner && repo) {
          invalidateCache(`/repos/${owner}/${repo}/releases`);
          navigate(`/repos/${owner}/${repo}/artifacts`, { replace: true });
        }
      } else {
        toast.error(`${i18n.t('上传失败：')}${detail.message}`);
      }
    };
    window.addEventListener(RELEASE_UPLOAD_RESULT_EVENT, handleResult);
    return () => window.removeEventListener(RELEASE_UPLOAD_RESULT_EVENT, handleResult);
  }, [navigate, owner, repo]);

  const backToArtifacts = () => {
    if (owner && repo) navigate(`/repos/${owner}/${repo}/artifacts`);
  };

  const handleUpload = async () => {
    if (!owner || !repo) return;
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
        void loadReleases();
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
    <div className="p-4 md:p-6 space-y-4 max-w-3xl mx-auto">
      <div className="flex items-center gap-2 text-sm text-muted-foreground flex-wrap">
        <button type="button" className="hover:text-accent" onClick={() => navigate('/repos')}>{i18n.t('仓库')}</button>
        <ChevronRight className="w-3 h-3" />
        <button type="button" className="hover:text-accent" onClick={() => navigate(`/repos/${owner}/${repo}`)}>{owner}/{repo}</button>
        <ChevronRight className="w-3 h-3" />
        <button type="button" className="hover:text-accent" onClick={backToArtifacts}>{i18n.t('产物')}</button>
        <ChevronRight className="w-3 h-3" />
        <span className="text-foreground">{i18n.t('上传产物')}</span>
      </div>

      <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
        <Upload className="w-5 h-5 text-primary" />
        {i18n.t('上传产物到 Release')}
      </h1>

      <div className="bg-card border border-border rounded-lg p-4 space-y-4">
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
            {loadingReleases ? (
              <p className="text-xs text-muted-foreground py-1">{i18n.t('加载 Release 列表...')}</p>
            ) : releases.length > 0 ? (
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

      <div className="flex items-center justify-end gap-2">
        <Button
          variant="ghost"
          className="border border-border text-muted-foreground hover:bg-secondary"
          onClick={backToArtifacts}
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
      </div>
    </div>
  );
}
