// 仓库详情页

import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import {
  Star,
  GitFork,
  AlertCircle,
  AlertTriangle,
  GitPullRequest,
  GitBranch,
  Users,
  Code,
  Clock,
  Globe,
  Lock,
  ChevronRight,
  Tag,
  Upload,
  Package,
  Trash2,
  Settings,
  Loader2,
  Play,
  MessageCircle,
  BookOpen,
  LayoutGrid,
  Network,
  RefreshCw,
  Share2,
  KeyRound,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  TooltipProvider,
} from '@/components/ui/tooltip';
import {
  getRepo,
  getOpenPullRequestCount,
  getReadme,
  getFileContent,
  getCommits,
  checkStarred,
  starRepo,
  unstarRepo,
  forkRepo,
  getRepoLanguages,
  formatRelativeTime,
  formatNumber,
  getLanguageColor,
  deleteRepo,
  updateRepo,
  syncFork,
  invalidateCache,
} from '@/services/github';
import type { GitHubRepo, GitHubCommit } from '@/types/types';
import MarkdownRenderer from '@/components/common/MarkdownRenderer';
import { UserLink } from '@/components/common/UserLink';
import { toast } from 'sonner';
import { copyToClipboard, decodeBase64Content } from '@/lib/utils';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { pageCache } from '@/lib/page-cache';
import i18n from "@/i18n";

export default function RepoDetailPage() {
  const { owner, repo: repoName } = useParams<{ owner: string; repo: string }>();
  // README 语言切换：?readme=README.zh-CN.md 时加载对应文件并作为 README 渲染
  const [searchParams] = useSearchParams();
  const readmeParam = searchParams.get('readme') || '';
  const navigate = useNavigate();
  const { state } = useLocation();
  const fromStarred = state?.fromList === '/starred';
  const backToList = () => {
    if (fromStarred) navigate(-1);
    else navigate('/repos');
  };
  const { user: currentUser } = useAuth();

  const [repo, setRepo] = useState<GitHubRepo | null>(null);
  const [openPulls, setOpenPulls] = useState<{ repository: string; count: number } | null>(null);
  const [readme, setReadme] = useState<string>('');
  // README 在仓库中的真实路径（Issue #21：用于解析正文里的相对链接/图片）
  const [readmePath, setReadmePath] = useState<string>('');
  const [commits, setCommits] = useState<GitHubCommit[]>([]);
  const [languages, setLanguages] = useState<Record<string, number>>({});
  const [starred, setStarred] = useState(false);
  const [loading, setLoading] = useState(true);
  const [starring, setStarring] = useState(false);
  const [forking, setForking] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [syncingFork, setSyncingFork] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editDesc, setEditDesc] = useState('');
  const [editPrivate, setEditPrivate] = useState(false);
  const [editRepoName, setEditRepoName] = useState('');
  const [updating, setUpdating] = useState(false);

  // 判断当前用户是否为仓库所有者
  const isOwner = !!(currentUser && owner && currentUser.login.toLowerCase() === owner.toLowerCase());

  useEffect(() => {
    if (!owner || !repoName) return;
    const controller = new AbortController();
    void getOpenPullRequestCount(owner, repoName, controller.signal).then(count => {
      if (!controller.signal.aborted) setOpenPulls({ repository: `${owner}/${repoName}`, count });
    }).catch(() => { /* The repository navigation remains usable if PR data is unavailable. */ });
    return () => controller.abort();
  }, [owner, repoName]);

  useEffect(() => {
    if (!owner || !repoName) return;

    const cacheKey = `repodetail:${owner}/${repoName}:${readmeParam || 'default'}`;

    // 命中缓存：立即恢复所有数据，不展示 loading
    const cached = pageCache.get<{
      repo: GitHubRepo;
      languages: Record<string, number>;
      readme: string;
      readmePath?: string;
      commits: GitHubCommit[];
      starred: boolean;
    }>(cacheKey);
    if (cached) {
      setRepo(cached.repo);
      setLanguages(cached.languages);
      setReadme(cached.readme);
      setReadmePath(cached.readmePath || '');
      setCommits(cached.commits);
      setStarred(cached.starred);
      setLoading(false);
      return;
    }

    const load = async () => {
      setLoading(true);
      try {
        const [repoData, langData] = await Promise.all([
          getRepo(owner, repoName),
          getRepoLanguages(owner, repoName),
        ]);
        setRepo(repoData);
        setLanguages(langData);

        // 非仓库所有者才需要检查 star 状态
        let starredVal = false;
        if (!isOwner) {
          starredVal = await checkStarred(owner, repoName).catch(() => false);
          setStarred(starredVal);
        }

        // 加载 README 和提交记录（不阻塞主内容）
        Promise.all([
          (readmeParam
            ? getFileContent(owner, repoName, readmeParam)
                .then((file) => ({ content: file.content, path: readmeParam }))
                .catch(() => getReadme(owner, repoName))
            : getReadme(owner, repoName)
          ).catch(() => null),
          getCommits(owner, repoName, { per_page: 10 }).catch(() => ({ data: [], hasNextPage: false })),
        ]).then(([readmeData, commitsResult]) => {
          const decoded = readmeData?.content ? decodeBase64Content(readmeData.content) : '';
          setReadme(decoded);
          setReadmePath(readmeData?.path || '');
          setCommits(commitsResult.data);
          // 所有数据就绪后写入缓存
          pageCache.set(cacheKey, {
            repo: repoData,
            languages: langData,
            readme: decoded,
            readmePath: readmeData?.path || '',
            commits: commitsResult.data,
            starred: starredVal,
          });
        });
      } catch (err) {
        toast.error(i18n.t('加载仓库信息失败'));
        console.error(err);
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [owner, repoName, isOwner, readmeParam]);

  const handleStar = async () => {
    if (!owner || !repoName) return;
    setStarring(true);
    try {
      const cacheKey = `repodetail:${owner}/${repoName}:${readmeParam || 'default'}`;
      if (starred) {
        await unstarRepo(owner, repoName);
        setStarred(false);
        setRepo((prev) => {
          const updated = prev ? { ...prev, stargazers_count: prev.stargazers_count - 1 } : prev;
          if (updated) pageCache.set(cacheKey, { repo: updated, languages, readme, readmePath, commits, starred: false });
          return updated;
        });
        toast.success(i18n.t('已取消收藏'));
      } else {
        await starRepo(owner, repoName);
        setStarred(true);
        setRepo((prev) => {
          const updated = prev ? { ...prev, stargazers_count: prev.stargazers_count + 1 } : prev;
          if (updated) pageCache.set(cacheKey, { repo: updated, languages, readme, readmePath, commits, starred: true });
          return updated;
        });
        toast.success(i18n.t('已收藏仓库'));
      }
    } catch {
      toast.error(i18n.t('操作失败'));
    } finally {
      setStarring(false);
    }
  };

  const handleFork = async () => {
    if (!owner || !repoName) return;
    setForking(true);
    try {
      const forked = await forkRepo(owner, repoName);
      toast.success(`Fork 成功！新仓库：${forked.full_name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : i18n.t('Fork 失败'));
    } finally {
      setForking(false);
    }
  };

  // 同步 Fork 上游（Issue #20：支持 sync fork）
  const handleSyncFork = async () => {
    if (!owner || !repoName || !repo || syncingFork) return;
    setSyncingFork(true);
    try {
      const result = await syncFork(owner, repoName, repo.default_branch);
      if (result.merge_type === 'none') {
        toast.info(i18n.t('已是最新，无需同步'));
      } else {
        toast.success(i18n.t('已同步上游最新代码'));
      }
      invalidateCache(`/repos/${owner}/${repoName}`);
      pageCache.invalidate(`repodetail:${owner}/${repoName}`);
      const updated = await getRepo(owner, repoName);
      setRepo(updated);
    } catch (err) {
      const status = (err as Error & { status?: number }).status;
      if (status === 409) {
        toast.error(i18n.t('存在合并冲突，请到 GitHub 网页端处理'));
      } else {
        toast.error(err instanceof Error ? err.message : i18n.t('同步失败'));
      }
    } finally {
      setSyncingFork(false);
    }
  };

  // 删除仓库
  const handleDeleteRepo = async () => {
    if (!owner || !repoName) return;
    if (deleteConfirmName !== repoName) { toast.error(i18n.t('仓库名称不一致')); return; }
    setDeleting(true);
    try {
      await deleteRepo(owner, repoName);
      pageCache.invalidate(`repodetail:${owner}/${repoName}`);
      pageCache.invalidate('repos:'); // 使仓库列表缓存失效
      toast.success(`已删除仓库 ${repoName}`);
      navigate('/repos');
    } catch (err) { toast.error(err instanceof Error ? err.message : i18n.t('删除失败')); }
    finally { setDeleting(false); }
  };


  const handleShareRepo = async () => {
    if (!repo) return;
    try {
      await copyToClipboard(repo.html_url);
      toast.success(i18n.t('已复制仓库链接'));
    } catch {
      toast.error(i18n.t('复制链接失败'));
    }
  };

  // 修改仓库信息
  const handleUpdateRepo = async () => {
    if (!owner || !repoName) return;
    setUpdating(true);
    try {
      const updated = await updateRepo(owner, repoName, { name: editRepoName.trim() || repoName, description: editDesc, private: editPrivate });
      setRepo(updated);
      // 更新缓存中的仓库信息
      const cacheKey = `repodetail:${owner}/${repoName}:${readmeParam || 'default'}`;
      const cached = pageCache.get<{ repo: GitHubRepo; languages: Record<string, number>; readme: string; readmePath?: string; commits: GitHubCommit[]; starred: boolean }>(cacheKey);
      if (cached) pageCache.set(cacheKey, { ...cached, repo: updated });
      pageCache.invalidate('repos:');
      toast.success(i18n.t('仓库信息已更新'));
      setEditDialogOpen(false);
      if (editRepoName.trim() && editRepoName.trim() !== repoName) navigate(`/repos/${owner}/${editRepoName.trim()}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('Public forks')) {
        toast.error(i18n.t('公开的 Fork 仓库不能设为私有，请新建独立仓库再迁移代码'));
      } else {
        toast.error(message || i18n.t('更新失败'));
      }
    }
    finally { setUpdating(false); }
  };

  const openEditDialog = () => {
    if (!repo) return;
    setEditDesc(repo.description || '');
    setEditPrivate(repo.private);
    setEditRepoName(repo.name);
    setEditDialogOpen(true);
  };

  // 计算语言占比
  const totalBytes = Object.values(languages).reduce((a, b) => a + b, 0);
  const langEntries = Object.entries(languages).sort(([, a], [, b]) => b - a).slice(0, 6);

  if (loading) {
    return (
      <div className="p-4 md:p-6 space-y-4 max-w-4xl mx-auto">
        <Skeleton className="h-8 w-64 bg-muted" />
        <Skeleton className="h-4 w-96 bg-muted" />
        <div className="flex gap-2">
          <Skeleton className="h-9 w-24 bg-muted" />
          <Skeleton className="h-9 w-24 bg-muted" />
        </div>
        <Skeleton className="h-48 w-full bg-muted" />
      </div>
    );
  }

  if (!repo) {
    return (
      <div className="p-6 text-center">
        <AlertCircle className="w-12 h-12 text-destructive mx-auto mb-3" />
        <p className="text-foreground font-medium">{i18n.t('仓库不存在或无权访问')}</p>
        <Button
          variant="outline"
          className="mt-4 border-border hover:bg-secondary"
          onClick={backToList}
        >
          {i18n.t(fromStarred ? '返回我的收藏' : '返回仓库列表')}</Button>
      </div>
    );
  }

  return (
    <TooltipProvider>
    <div className="p-4 md:p-6 space-y-4 max-w-5xl mx-auto">
      {/* 仓库标题 */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <button
            type="button"
            className="hover:text-accent transition-colors"
            onClick={backToList}
          >
            {i18n.t(fromStarred ? '我的收藏' : '仓库')}</button>
          <ChevronRight className="w-3 h-3" />
          <span className="text-foreground truncate">{repo.full_name}</span>
        </div>
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <UserLink
                login={repo.owner.login}
                className="inline-flex items-center gap-1.5 min-w-0 hover:text-accent transition-colors"
              >
                <Avatar className="w-6 h-6 shrink-0">
                  <AvatarImage src={repo.owner.avatar_url} alt={repo.owner.login} />
                  <AvatarFallback className="bg-secondary text-[10px]">
                    {repo.owner.login.substring(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <span className="text-lg font-semibold text-foreground truncate">{repo.owner.login}</span>
              </UserLink>
              <span className="text-muted-foreground text-lg">/</span>
              <h1 className="text-xl font-bold text-foreground text-balance min-w-0 break-words">{repo.name}</h1>
            </div>
            <div className="flex items-center gap-2 flex-wrap mt-2">
              <Badge variant="outline" className="border-border text-muted-foreground text-xs">
                {repo.private ? <><Lock className="w-3 h-3 mr-1" />{i18n.t('私有')}</> : <><Globe className="w-3 h-3 mr-1" />{i18n.t('公开')}</>}
              </Badge>
              {repo.archived && (
                <Badge variant="outline" className="border-warning text-warning text-xs">{i18n.t('已归档')}</Badge>
              )}
              {isOwner && (
                <Badge className="bg-primary/15 text-primary border border-primary/30 text-xs">{i18n.t('我的仓库')}</Badge>
              )}
            </div>
            {repo.description && (
              <p className="text-sm text-muted-foreground mt-1 text-pretty">{repo.description}</p>
            )}
            {/* 仓库操作 */}
            <div className="flex flex-nowrap items-center gap-1 mt-2 pb-2 border-b border-border overflow-x-auto scrollbar-none">
              <Button
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-xs gap-1.5 shrink-0 text-muted-foreground hover:bg-secondary hover:text-foreground"
                onClick={handleShareRepo}
                title={i18n.t('分享仓库链接')}
              >
                <Share2 className="w-3.5 h-3.5" />{i18n.t('分享')}
              </Button>
              {isOwner && (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2 text-xs gap-1.5 shrink-0 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    onClick={openEditDialog}
                    title={i18n.t('仓库设置')}
                  >
                    <Settings className="w-3.5 h-3.5" />{i18n.t('设置')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2 text-xs gap-1.5 shrink-0 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    onClick={() => navigate(`/repos/${repo.full_name}/actions/secrets`)}
                    title={i18n.t('Actions 密钥与变量')}
                  >
                    <KeyRound className="w-3.5 h-3.5" />{i18n.t('密钥')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2 text-xs gap-1.5 shrink-0 text-destructive/80 hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => { setDeleteConfirmName(''); setDeleteDialogOpen(true); }}
                    title={i18n.t('删除仓库')}
                  >
                    <Trash2 className="w-3.5 h-3.5" />{i18n.t('删除')}
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 统计行 —— 根据 isOwner 显示不同操作 */}
      <div className="flex flex-wrap items-center gap-2">
        {/* 自己的 Fork 仓库：同步上游 */}
        {isOwner && repo.fork && (
          <Button
            variant="outline"
            size="sm"
            className="border-border h-8"
            onClick={handleSyncFork}
            disabled={syncingFork}
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${syncingFork ? 'animate-spin' : ''}`} />
            {syncingFork ? i18n.t('同步中...') : i18n.t('同步上游')}
          </Button>
        )}
        {/* 他人仓库：显示 Star 和 Fork 操作按钮 */}
        {!isOwner && (
          <>
            <Button
              variant="outline"
              size="sm"
              className={`border-border h-8 ${starred ? 'text-warning border-warning' : 'text-foreground hover:bg-secondary'}`}
              onClick={handleStar}
              disabled={starring}
            >
              <Star className={`w-3.5 h-3.5 mr-1.5 ${starred ? 'fill-warning' : ''}`} />
              {starred ? i18n.t('已收藏') : i18n.t('收藏')}
              <span className="ml-1.5 text-xs text-muted-foreground">{formatNumber(repo.stargazers_count)}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="border-border hover:bg-secondary h-8"
              onClick={handleFork}
              disabled={forking}
            >
              {forking
                ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{i18n.t('Fork 中')}</>
                : <><GitFork className="w-3.5 h-3.5 mr-1.5" />Fork</>
              }
              <span className="ml-1.5 text-xs text-muted-foreground">{formatNumber(repo.forks_count)}</span>
            </Button>
          </>
        )}
        {/* 自己的仓库：Star/Fork 数只读展示 + 查看 Forks 按钮 */}
        {isOwner && (
          <>
            <Button
              variant="outline"
              size="sm"
              className="border-border hover:bg-secondary h-8"
              onClick={() => navigate(`/repos/${repo.full_name}/stargazers`)}
            >
              <Star className="w-3.5 h-3.5 mr-1.5 text-warning" />
              {i18n.t('收藏者')}<span className="ml-1.5 text-xs text-muted-foreground">{formatNumber(repo.stargazers_count)}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="border-border hover:bg-secondary h-8"
              onClick={() => navigate(`/repos/${repo.full_name}/forks`)}
            >
              <Network className="w-3.5 h-3.5 mr-1.5" />
              {i18n.t('查看 Forks')}<span className="ml-1.5 text-xs text-muted-foreground">{formatNumber(repo.forks_count)}</span>
            </Button>
          </>
        )}
        {repo.license && (
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Tag className="w-3.5 h-3.5" />
            {repo.license.spdx_id}
          </div>
        )}
      </div>

      {/* 功能导航网格 —— 统一数组，ownerOnly 字段按 isOwner 过滤 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {([
          // ── 前列：高频入口（所有人可见）──
          { label: i18n.t('代码浏览'),        icon: Code,           path: 'code',          count: null,                   ownerOnly: false },
          { label: i18n.t('产物下载'),        icon: Package,        path: 'artifacts',     count: null,                   ownerOnly: false },
          // ── 前列：管理入口（仅 owner）──
          { label: i18n.t('Pages 部署'),      icon: Globe,          path: 'pages',         count: null,                   ownerOnly: true  },
          // ── 核心协作功能（所有人可见）──
          { label: 'Issues',          icon: AlertCircle,    path: 'issues',        count: repo.open_issues_count, ownerOnly: false },
          { label: 'Pull Requests',   icon: GitPullRequest, path: 'pulls',         count: openPulls?.repository === `${owner}/${repoName}` ? openPulls.count : null, ownerOnly: false },
          { label: i18n.t('提交历史'),        icon: Clock,          path: 'commits',       count: null,                   ownerOnly: false },
          { label: isOwner ? i18n.t('分支管理') : i18n.t('分支浏览'), icon: GitBranch, path: 'branches', count: null,             ownerOnly: false },
          { label: 'Actions',         icon: Play,           path: 'actions',       count: null,                   ownerOnly: false },
          // ── 管理功能（仅 owner）──
          { label: i18n.t('协作者'),          icon: Users,          path: 'collaborators', count: null,                   ownerOnly: true  },
          { label: i18n.t('上传文件'),        icon: Upload,         path: 'upload',        count: null,                   ownerOnly: true  },
          // ── 社区功能（所有人可见）──
          { label: 'Discussions',     icon: MessageCircle,  path: 'discussions',   count: null,                   ownerOnly: false },
          { label: 'Wiki',            icon: BookOpen,       path: 'wiki',          count: null,                   ownerOnly: false },
          { label: 'Projects',        icon: LayoutGrid,     path: 'projects',      count: null,                   ownerOnly: false },
        ] as Array<{ label: string; icon: React.ElementType; path: string; count: number | null; ownerOnly: boolean }>)
          .filter((item) => !item.ownerOnly || isOwner)
          .map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.path}
                type="button"
                className="bg-card border border-border rounded-lg p-3 hover:bg-secondary/50 transition-colors text-left group"
                onClick={() => navigate(`/repos/${repo.full_name}/${item.path}`)}
              >
                <div className="flex items-center gap-2">
                  <Icon className="w-4 h-4 text-muted-foreground group-hover:text-accent transition-colors shrink-0" />
                  <span className="text-sm text-foreground group-hover:text-accent transition-colors truncate">{item.label}</span>
                  {item.count !== null && (
                    <Badge variant="outline" className="ml-auto border-border text-muted-foreground text-xs shrink-0">
                      {item.count}
                    </Badge>
                  )}
                </div>
              </button>
            );
          })}

        {/* 他人仓库：查看 Forks 列表 */}
        {!isOwner && (
          <button
            type="button"
            className="bg-card border border-border rounded-lg p-3 hover:bg-secondary/50 transition-colors text-left group"
            onClick={() => navigate(`/repos/${repo.full_name}/forks`)}
          >
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-muted-foreground group-hover:text-accent transition-colors shrink-0" />
              <span className="text-sm text-foreground group-hover:text-accent transition-colors truncate">{i18n.t('Fork 列表')}</span>
              <Badge variant="outline" className="ml-auto border-border text-muted-foreground text-xs shrink-0">
                {formatNumber(repo.forks_count)}
              </Badge>
            </div>
          </button>
        )}
      </div>

      {/* 主内容标签 */}
      <Tabs defaultValue="readme" className="space-y-4">
        <TabsList className="bg-secondary border border-border">
          <TabsTrigger value="readme" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground">
            README
          </TabsTrigger>
          <TabsTrigger value="commits" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground">
            {i18n.t('最近提交')}</TabsTrigger>
          <TabsTrigger value="stats" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground">
            {i18n.t('统计')}</TabsTrigger>
        </TabsList>

        {/* README */}
        <TabsContent value="readme">
          <Card className="bg-card border-border">
            <CardContent className="p-6">
              {readme ? (
                <MarkdownRenderer
                  content={readme}
                  repoContext={{
                    owner: owner!,
                    repo: repoName!,
                    ref: repo?.default_branch,
                    path: readmePath || 'README.md',
                  }}
                />
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <Code className="w-10 h-10 mx-auto mb-3" />
                  <p>{i18n.t('暂无 README')}</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 最近提交 */}
        <TabsContent value="commits">
          <Card className="bg-card border-border">
            <CardContent className="p-0">
              {commits.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">{i18n.t('暂无提交记录')}</div>
              ) : (
                <div className="divide-y divide-border">
                  {commits.map((commit) => (
                    <div key={commit.sha} className="p-4 hover:bg-secondary/50 transition-colors cursor-pointer" onClick={() => navigate(`/repos/${repo.full_name}/commits/${commit.sha}`)}>
                      <div className="flex items-start gap-3">
                        <Avatar className="w-7 h-7 shrink-0">
                          <AvatarImage src={commit.author?.avatar_url} />
                          <AvatarFallback className="bg-secondary text-xs">
                            {commit.commit.author.name.substring(0, 1)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-foreground font-medium line-clamp-1 text-balance">
                            {commit.commit.message.split('\n')[0]}
                          </p>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            <span className="text-xs text-muted-foreground">
                              {commit.commit.author.name}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {formatRelativeTime(commit.commit.author.date)}
                            </span>
                          </div>
                        </div>
                        <a
                          href={commit.html_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <code className="text-xs bg-secondary border border-border px-2 py-1 rounded font-mono text-accent hover:bg-secondary/80">
                            {commit.sha.substring(0, 7)}
                          </code>
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          <div className="text-center mt-3">
            <Button
              variant="outline"
              size="sm"
              className="border-border hover:bg-secondary"
              onClick={() => navigate(`/repos/${repo.full_name}/commits`)}
            >
              {i18n.t('查看全部提交')}<ChevronRight className="w-4 h-4 ml-1" />
            </Button>
          </div>
        </TabsContent>

        {/* 统计 */}
        <TabsContent value="stats">
          <div className="space-y-4">
            {/* 仓库信息 */}
            <Card className="bg-card border-border">
              <CardContent className="p-4 grid grid-cols-2 md:grid-cols-3 gap-4">
                {[
                  { label: i18n.t('默认分支'), value: repo.default_branch, icon: GitBranch },
                  { label: i18n.t('最近推送'), value: formatRelativeTime(repo.pushed_at), icon: Clock },
                  { label: i18n.t('仓库大小'), value: `${(repo.size / 1024).toFixed(1)} MB`, icon: Code },
                ].map((stat) => {
                  const Icon = stat.icon;
                  return (
                    <div key={stat.label} className="space-y-1">
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Icon className="w-3 h-3" />
                        {stat.label}
                      </div>
                      <p className="text-sm font-medium text-foreground">{stat.value}</p>
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            {/* 语言统计 */}
            {langEntries.length > 0 && (
              <Card className="bg-card border-border">
                <CardContent className="p-4 space-y-3">
                  <h3 className="text-sm font-medium text-foreground">{i18n.t('编程语言')}</h3>
                  <div className="flex h-2 rounded-full overflow-hidden gap-px">
                    {langEntries.map(([lang, bytes]) => (
                      <div
                        key={lang}
                        className="h-full first:rounded-l-full last:rounded-r-full"
                        style={{
                          width: `${(bytes / totalBytes) * 100}%`,
                          backgroundColor: getLanguageColor(lang),
                        }}
                        title={`${lang}: ${((bytes / totalBytes) * 100).toFixed(1)}%`}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {langEntries.map(([lang, bytes]) => (
                      <div key={lang} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: getLanguageColor(lang) }}
                        />
                        <span className="text-foreground">{lang}</span>
                        <span>{((bytes / totalBytes) * 100).toFixed(1)}%</span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Topics */}
            {repo.topics && repo.topics.length > 0 && (
              <Card className="bg-card border-border">
                <CardContent className="p-4 space-y-2">
                  <h3 className="text-sm font-medium text-foreground">Topics</h3>
                  <div className="flex flex-wrap gap-2">
                    {repo.topics.map((topic) => (
                      <Badge key={topic} variant="outline" className="border-accent/40 text-accent bg-accent/10 text-xs">
                        {topic}
                      </Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* ── 删除仓库确认对话框（仅 owner 可触发） ── */}
      {isOwner && (
        <AlertDialog open={deleteDialogOpen} onOpenChange={(open) => { if (!open) { setDeleteDialogOpen(false); setDeleteConfirmName(''); } }}>
          <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-foreground flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-destructive" />{i18n.t('删除仓库')}</AlertDialogTitle>
              <AlertDialogDescription className="text-muted-foreground text-sm space-y-2">
                <span>{i18n.t('此操作将永久删除')}</span>
                <code className="font-mono text-foreground bg-secondary px-1.5 py-0.5 rounded text-xs">{`${owner}/${repoName}`}</code>
                <span>{i18n.t('，包括所有代码、Issues、PR 等，且不可恢复。')}</span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="px-1 py-2 space-y-1.5">
              <Label className="text-sm font-normal text-foreground">
                {i18n.t('请输入仓库名称')}<code className="font-mono bg-secondary px-1 rounded text-xs">{repoName}</code> {i18n.t('确认删除')}</Label>
              <Input value={deleteConfirmName} onChange={(e) => setDeleteConfirmName(e.target.value)} placeholder={repoName ?? ''} className="bg-secondary border-border text-foreground placeholder:text-muted-foreground font-mono" />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel className="border-border hover:bg-secondary" onClick={() => { setDeleteDialogOpen(false); setDeleteConfirmName(''); }}>{i18n.t('取消')}</AlertDialogCancel>
              <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={handleDeleteRepo} disabled={deleting || deleteConfirmName !== repoName}>
                {deleting ? i18n.t('删除中...') : i18n.t('确认删除')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* ── 仓库设置对话框（仅 owner 可触发） ── */}
      {isOwner && (
        <Dialog open={editDialogOpen} onOpenChange={(open) => { if (!open) setEditDialogOpen(false); }}>
          <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border">
            <DialogHeader>
              <DialogTitle className="text-foreground flex items-center gap-2">
                <Settings className="w-4 h-4 text-primary" />{i18n.t('仓库设置')}</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-sm font-normal text-foreground">{i18n.t('仓库名称')}</Label>
                <Input value={editRepoName} onChange={(e) => setEditRepoName(e.target.value)} placeholder={repoName} className="bg-secondary border-border text-foreground placeholder:text-muted-foreground font-mono" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-sm font-normal text-foreground">{i18n.t('仓库描述')}</Label>
                <Textarea value={editDesc} onChange={(e) => setEditDesc(e.target.value)} placeholder={i18n.t('简短描述这个仓库...')} rows={3} className="bg-secondary border-border text-foreground placeholder:text-muted-foreground resize-none" />
              </div>
              <div className="flex items-center gap-3">
                <button type="button" className={`flex items-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors ${!editPrivate ? "border-primary text-primary bg-primary/10" : "border-border text-muted-foreground hover:bg-secondary"}`} onClick={() => setEditPrivate(false)}>
                  <Globe className="w-3.5 h-3.5" />{i18n.t('公开')}</button>
                <button
                  type="button"
                  disabled={repo.fork && !repo.private}
                  title={repo.fork && !repo.private ? i18n.t('公开的 Fork 仓库不能直接设为私有') : undefined}
                  className={`flex items-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors ${repo.fork && !repo.private ? 'cursor-not-allowed border-border text-muted-foreground/50' : editPrivate ? 'border-primary text-primary bg-primary/10' : 'border-border text-muted-foreground hover:bg-secondary'}`}
                  onClick={() => setEditPrivate(true)}
                >
                  <Lock className="w-3.5 h-3.5" />{i18n.t('私有')}</button>
              </div>
              {repo.fork && !repo.private && (
                <p className="text-xs text-muted-foreground">
                  {i18n.t('公开的 Fork 仓库不能直接设为私有，需要新建独立仓库再迁移代码')}
                </p>
              )}
            </div>
            <DialogFooter className="gap-2">
              <Button variant="ghost" className="border border-border text-muted-foreground hover:bg-secondary" onClick={() => setEditDialogOpen(false)}>{i18n.t('取消')}</Button>
              <Button className="bg-primary text-primary-foreground hover:bg-primary/90" onClick={handleUpdateRepo} disabled={updating}>
                {updating ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{i18n.t('保存中...')}</> : i18n.t('保存更改')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
    </TooltipProvider>
  );
}
