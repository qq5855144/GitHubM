// AI 助手共享工具函数 & 常量
import { normalizeApiKey, normalizeBaseEndpoint } from '@/lib/ai-endpoint';
import React, { useState } from 'react';
import { LEGACY_CUSTOM_PROVIDER_ID } from './aiTypes';
import type { CustomModelSettings, CustomProvider, ModelConfig, ModelType, SSEChunk } from './aiTypes';
import DiffBlock from './DiffBlock';
import CodeBlock from './CodeBlock';
import { WenxinIcon, DeepSeekIcon, GeminiIcon, QwenIcon, OpenAIIcon, CustomIcon } from './ModelIcons';
import {
  FolderOpen, BookOpen, Search, FileCode2, Pencil,
  GitBranch, GitCommit, GitMerge, CircleAlert,
  Play, ListChecks, BugPlay, LayoutDashboard,
  FolderSearch, ScanSearch, Files, GitPullRequest,
  Cpu, Wrench, Loader2, ChevronDown, ChevronRight, BrainCircuit,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import i18n from "@/i18n";
import { getSecureItem, setSecureItem, removeSecureItem } from '@/lib/secureStorage';

// ── 模型类型（从 aiTypes 导入，在此仅重导出供外部使用）──────────────────────────────
export type { ModelType };

export interface ModelDef {
  type: ModelType;
  label: string;
  desc: string;
  badge?: string;
  models?: { value: string; label: string }[];
  needKey: boolean;
  needEndpoint: boolean;
  keyPlaceholder?: string;
  docsUrl?: string;
  /** 头像显示文字（1-2字）*/
  avatarText: string;
  /** 头像渐变起始色 */
  avatarFrom: string;
  /** 头像渐变结束色 */
  avatarTo: string;
  /** 品牌 SVG 图标组件（优先级高于渐变文字）*/
  Icon?: React.FC<{ className?: string; style?: React.CSSProperties }>;
}

export const MODEL_DEFS: ModelDef[] = [
  {
    type: 'gemini',
    label: 'Google Gemini',
    desc: i18n.t('谷歌 Gemini 系列，上下文窗口超大'),
    badge: i18n.t('免费'),
    models: [
      { value: 'gemini-2.5-flash-preview-05-20', label: i18n.t('Gemini 2.5 Flash（速度快 · 推荐）') },
      { value: 'gemini-2.5-pro-preview-05-06', label: i18n.t('Gemini 2.5 Pro（最强代码能力）') },
      { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
    ],
    needKey: true,
    needEndpoint: false,
    keyPlaceholder: 'AIzaSy-xxxxxxxxxxxxxxxx',
    docsUrl: 'https://aistudio.google.com/app/apikey',
    avatarText: 'G',
    avatarFrom: '#1a73e8',
    avatarTo: '#34a853',
    Icon: GeminiIcon,
  },
  {
    type: 'deepseek',
    label: 'DeepSeek',
    desc: i18n.t('代码能力极强，中文理解出色，价格极低'),
    badge: i18n.t('低价'),
    models: [
      // 新命名（2026-05，推荐使用）
      { value: 'deepseek-v4-flash', label: i18n.t('DeepSeek V4 Flash（快速 · 低价 · 推荐）') },
      { value: 'deepseek-v4-pro', label: i18n.t('DeepSeek V4 Pro（深度思考 · 当前 2.5 折）') },
      // 旧名称兼容（2026/07/24 后弃用）
      { value: 'deepseek-chat', label: i18n.t('DeepSeek Chat（旧名，即将弃用）') },
      { value: 'deepseek-reasoner', label: i18n.t('DeepSeek Reasoner（旧名，即将弃用）') },
    ],
    needKey: true,
    needEndpoint: false,
    keyPlaceholder: 'sk-xxxxxxxxxxxxxxxx',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    avatarText: 'DS',
    avatarFrom: '#0ea5e9',
    avatarTo: '#0284c7',
    Icon: DeepSeekIcon,
  },
  {
    type: 'qwen',
    label: i18n.t('Qwen 通义千问'),
    desc: i18n.t('阿里云 Qwen 2.5 Coder，中文支持优秀'),
    badge: i18n.t('免费额度'),
    models: [
      { value: 'qwen2.5-coder-32b-instruct', label: i18n.t('Qwen2.5 Coder 32B（最强代码 · 推荐）') },
      { value: 'qwen2.5-coder-7b-instruct', label: i18n.t('Qwen2.5 Coder 7B（轻量快速）') },
      { value: 'qwen-plus', label: i18n.t('Qwen Plus（通用对话）') },
      { value: 'qwen-turbo', label: i18n.t('Qwen Turbo（极速）') },
    ],
    needKey: true,
    needEndpoint: false,
    keyPlaceholder: 'sk-xxxxxxxxxxxxxxxx',
    docsUrl: 'https://dashscope.console.aliyun.com/apiKey',
    avatarText: i18n.t('千'),
    avatarFrom: '#7c3aed',
    avatarTo: '#a855f7',
    Icon: QwenIcon,
  },
  {
    type: 'openai',
    label: 'OpenAI GPT',
    desc: i18n.t('需填入 OpenAI API Key'),
    models: [
      { value: 'gpt-4o-mini', label: i18n.t('GPT-4o Mini（推荐）') },
      { value: 'gpt-4o', label: 'GPT-4o' },
      { value: 'gpt-3.5-turbo', label: 'GPT-3.5 Turbo' },
    ],
    needKey: true,
    needEndpoint: false,
    keyPlaceholder: 'sk-xxxxxxxxxxxxxxxx',
    docsUrl: 'https://platform.openai.com/api-keys',
    avatarText: 'AI',
    avatarFrom: '#10a37f',
    avatarTo: '#059669',
    Icon: OpenAIIcon,
  },
  {
    type: 'openrouter',
    label: 'OpenRouter 免费模型',
    desc: i18n.t('免费模型聚合，注册即可获取 Key，按平台免费额度调用'),
    badge: i18n.t('免费'),
    models: [
      { value: 'particle-ai/particle-1:free', label: i18n.t('Particle-1（代码专用 · 推荐）') },
      { value: 'openrouter/free', label: i18n.t('自动选择免费模型') },
      { value: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: i18n.t('Nemotron 3 Ultra（复杂推理）') },
      { value: 'inclusionai/ling-3.2-flash:free', label: 'Ling 3.2 Flash (free)' },
      { value: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B (free)' },
      { value: 'baidu/ernie-5.5-flash-preview:free', label: 'ERNIE 5.5 Flash Preview (free)' },
    ],
    needKey: true,
    needEndpoint: false,
    keyPlaceholder: 'sk-or-v1-xxxxxxxxxxxxxxxx',
    docsUrl: 'https://openrouter.ai/settings/keys',
    avatarText: 'OR',
    avatarFrom: '#6366f1',
    avatarTo: '#8b5cf6',
    Icon: CustomIcon,
  },
  {
    type: 'custom',
    label: i18n.t('自定义接口'),
    desc: i18n.t('兼容 OpenAI 格式的任意接口'),
    needKey: false,
    needEndpoint: true,
    keyPlaceholder: i18n.t('Bearer token 或 API Key'),
    avatarText: '{}',
    avatarFrom: '#64748b',
    avatarTo: '#475569',
    Icon: CustomIcon,
  },
];

// ── 快捷指令 ────────────────────────────────────────────────────────────────────

export const QUICK_PROMPTS = [
  // 探索类
  { icon: FolderSearch,   label: i18n.t('文件树'),      text: i18n.t('请用 file_tree 工具获取完整项目文件树（深度3），分析项目结构和技术栈') },
  { icon: FolderOpen,     label: i18n.t('项目结构'),    text: i18n.t('帮我分析一下这个仓库的整体项目结构和技术栈，包括主要目录和核心文件') },
  { icon: BookOpen,       label: i18n.t('查看 README'), text: i18n.t('请读取并展示 README.md 的内容') },
  { icon: ScanSearch,     label: i18n.t('搜索 TODO'),   text: i18n.t('请用 search_code 工具搜索仓库中所有包含 TODO 注释的代码位置，列出需要完成的工作') },
  { icon: Files,          label: i18n.t('批量读取'),    text: '请列出根目录文件，然后用 batch_read 工具同时读取 README.md 和主要配置文件（如 package.json、build.gradle 等）' },
  // 编辑类
  { icon: FileCode2,      label: i18n.t('代码审查'),    text: '请先用 file_tree 获取项目结构，然后挑选 3-5 个主要源码文件进行代码质量审查，给出改进建议' },
  { icon: Pencil,         label: i18n.t('优化 README'), text: i18n.t('请读取 README.md，帮我优化内容使其更专业完整，然后用 write_file 写入更新') },
  { icon: Wrench,         label: i18n.t('重构建议'),    text: i18n.t('请分析项目文件树，找出可以重构优化的模块，并给出具体建议') },
  // Git 操作类
  { icon: GitBranch,      label: i18n.t('列出分支'),    text: i18n.t('请列出该仓库所有的分支') },
  { icon: GitCommit,      label: i18n.t('提交历史'),    text: i18n.t('请展示仓库最近 10 条提交记录，并总结最近的变更方向') },
  { icon: GitMerge,       label: i18n.t('查看 PR'),     text: i18n.t('请列出该仓库所有 open 状态的 Pull Request') },
  { icon: GitPullRequest, label: i18n.t('创建 PR'),     text: i18n.t('请帮我创建一个 Pull Request，从当前分支合并到默认分支，标题总结最近的修改内容') },
  { icon: CircleAlert,    label: i18n.t('查看 Issues'), text: i18n.t('请列出该仓库所有 open 状态的 Issues，并按优先级分类总结') },
  // CI/CD 类
  { icon: Play,           label: i18n.t('工作流列表'),  text: i18n.t('请列出仓库所有 GitHub Actions 工作流文件及其状态') },
  { icon: ListChecks,     label: i18n.t('最近部署'),    text: i18n.t('请查看最近 5 次 GitHub Actions 运行记录，告诉我哪些成功、哪些失败') },
  { icon: BugPlay,        label: i18n.t('排查失败'),    text: '请找出最近一次失败的工作流运行，查看 Job 列表，下载失败 Job 的日志，分析报错原因并给出修复建议' },
  { icon: Cpu,            label: i18n.t('自动修复'),    text: i18n.t('请找出最近一次失败的工作流，分析日志，定位问题源码，自动修复并提交到当前分支') },
  { icon: LayoutDashboard,label: i18n.t('查看 Secrets'),'text': i18n.t('请列出该仓库配置的 Actions Secrets 名称（不含值），检查是否有缺失的环境变量') },
];

// ── 纯工具函数 ──────────────────────────────────────────────────────────────────

const MODEL_CONFIG_KEY = 'ai_assistant_model_config';
const CUSTOM_MODEL_SETTINGS_KEY = 'ai_assistant_custom_model_settings';
/** 旧版本内置代理默认值：仅在用户从未主动选择时自动迁移为直连 */
const LEGACY_DEFAULT_PROXY = 'https://llm.callact.xyz';

/**
 * 将 API Key 部分掩码显示（隐藏状态）：保留前 4 位 + 后 4 位，中间用 * 替代。
 * 避免使用 type="password" 触发 Android WebView 安全键盘。
 */
export function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '*'.repeat(key.length);
  return key.slice(0, 4) + '*'.repeat(Math.min(key.length - 8, 20)) + key.slice(-4);
}

export function getModelDef(type: ModelType): ModelDef {
  return MODEL_DEFS.find(m => m.type === type) ?? MODEL_DEFS[0];
}

/** 模型展示名：去掉「（速度快 · 推荐）」这类括注 */
export function modelDisplayName(label?: string): string {
  return (label || '').replace(/[（(][^）)]*[）)]/g, '').trim();
}

function customModelSettings(config: CustomModelSettings): CustomModelSettings {
  const { endpoint, model, supportsTools, supportsVision, stream, customModels, manualModels } = config;
  return { endpoint, model, supportsTools, supportsVision, stream, customModels, manualModels };
}

function readLegacyCustomProviders(config: ModelConfig): CustomProvider[] {
  const active = config.type === 'custom' && Boolean(config.endpoint);
  try {
    const settings: CustomModelSettings = active ? config : JSON.parse(getSecureItem(CUSTOM_MODEL_SETTINGS_KEY) || '{}') ?? {};
    const endpoint = normalizeBaseEndpoint(settings.endpoint);
    if (!endpoint) return [];
    const apiKey = active ? config.api_key : getSecureItem('ai_api_key_custom') ?? undefined;
    return [{
      ...customModelSettings(settings),
      id: LEGACY_CUSTOM_PROVIDER_ID,
      endpoint,
      api_key: normalizeApiKey(apiKey) || undefined,
    }];
  } catch {
    return [];
  }
}

function readModelSettings(): { config: ModelConfig; customProviders: CustomProvider[] } {
  let stored: (ModelConfig & { customProviders?: CustomProvider[] }) | undefined;
  try {
    stored = JSON.parse(getSecureItem(MODEL_CONFIG_KEY) || 'null') ?? undefined;
  } catch { /* ignore */ }
  const { customProviders, ...config } = stored?.type ? stored : { type: 'deepseek' as const };
  const providers = customProviders ?? readLegacyCustomProviders(config);
  // 旧版本内置的代理已停止维护，将其迁移为直连。
  if (config.proxy_url?.trim().replace(/\/+$/, '') === LEGACY_DEFAULT_PROXY) delete config.proxy_url;
  if (config.type === 'wenxin') return { config: { type: 'deepseek' }, customProviders: providers };
  if (config.type === 'custom' && !customProviders && providers.length) {
    config.customProviderId = LEGACY_CUSTOM_PROVIDER_ID;
  }
  return { config, customProviders: providers };
}

export function withCustomProvider(config: ModelConfig, provider?: CustomProvider): ModelConfig {
  return {
    ...config,
    ...customModelSettings(provider ?? {}),
    type: 'custom',
    customProviderId: provider?.id,
    api_key: provider?.api_key,
  };
}

export function loadModelConfig(): ModelConfig {
  const { config, customProviders } = readModelSettings();
  if (config.type !== 'custom') return config;
  const provider = customProviders.find(item => item.id === config.customProviderId);
  return withCustomProvider(config, provider);
}

export function loadCustomProviders(): CustomProvider[] {
  return readModelSettings().customProviders;
}

export function getCustomModelOptions(config: CustomModelSettings) {
  const models = new Map<string, string>();
  for (const { id, name } of config.customModels ?? []) models.set(id, name);
  for (const id of [config.model, ...(config.manualModels ?? [])]) {
    const model = id?.trim();
    if (model && !models.has(model)) models.set(model, model);
  }
  return Array.from(models, ([value, label]) => ({ value, label }));
}

/** 兼容旧的单接口调用方。会话应直接按接口 ID 读取。 */
export function loadCustomModelSettings(config: ModelConfig): CustomModelSettings {
  if (config.type === 'custom') return customModelSettings(config);
  const [provider] = loadCustomProviders();
  return provider ? customModelSettings(provider) : {};
}

function writeModelSettings(config: ModelConfig, customProviders: CustomProvider[]): void {
  const persisted = config.type === 'custom'
    ? { ...withCustomProvider(config), customProviderId: config.customProviderId }
    : { ...config, customProviderId: undefined };
  const value = JSON.stringify({ ...persisted, customProviders });
  setSecureItem(MODEL_CONFIG_KEY, value);
  // Web 的存储适配层会忽略配额错误，确认写入后才清理旧配置。
  if (getSecureItem(MODEL_CONFIG_KEY) !== value) throw new Error('模型设置写入失败');
  removeSecureItem(CUSTOM_MODEL_SETTINGS_KEY);
  removeSecureItem('ai_api_key_custom');
}

function buildCustomProvider(config: ModelConfig, id: string, name?: string): CustomProvider {
  return {
    ...customModelSettings(config),
    id,
    name,
    endpoint: normalizeBaseEndpoint(config.endpoint),
    api_key: normalizeApiKey(config.api_key) || undefined,
  };
}

function upsertCustomProvider(providers: CustomProvider[], provider: CustomProvider): CustomProvider[] {
  if (!providers.some(item => item.id === provider.id)) return [...providers, provider];
  return providers.map(item => item.id === provider.id ? provider : item);
}

export function saveCustomProvider(draft: ModelConfig, name: string): void {
  const { config, customProviders } = readModelSettings();
  const id = draft.customProviderId ?? crypto.randomUUID();
  if (draft.customProviderId && !customProviders.some(provider => provider.id === id)) {
    throw new Error('自定义接口已删除');
  }
  const provider = buildCustomProvider(draft, id, name.trim() || undefined);
  if (!provider.endpoint || !provider.model?.trim()) throw new Error('自定义接口配置无效');
  if (!provider.name && id !== LEGACY_CUSTOM_PROVIDER_ID) provider.name = new URL(provider.endpoint).host;
  const nextConfig = customProviders.length ? config : withCustomProvider(config, provider);
  writeModelSettings(nextConfig, upsertCustomProvider(customProviders, provider));
}

export function setDefaultCustomProvider(id: string): void {
  const { config, customProviders } = readModelSettings();
  const provider = customProviders.find(item => item.id === id);
  if (!provider?.model) throw new Error('请先选择或输入模型 ID');
  writeModelSettings(withCustomProvider(config, provider), customProviders);
}

export function deleteCustomProvider(id: string): void {
  const { config, customProviders } = readModelSettings();
  const nextConfig = config.customProviderId === id ? withCustomProvider(config) : config;
  writeModelSettings(nextConfig, customProviders.filter(provider => provider.id !== id));
}

export function saveModelConfig(cfg: ModelConfig): void {
  const { customProviders } = readModelSettings();
  if (cfg.type === 'custom') {
    // 仅旧调用方会把完整的单接口配置直接存为默认配置。
    if (!cfg.customProviderId && cfg.endpoint) {
      const existing = customProviders.find(provider => provider.id === LEGACY_CUSTOM_PROVIDER_ID);
      const provider = buildCustomProvider(cfg, LEGACY_CUSTOM_PROVIDER_ID, existing?.name);
      if (provider.endpoint) {
        writeModelSettings(withCustomProvider(cfg, provider), upsertCustomProvider(customProviders, provider));
        return;
      }
    }
    writeModelSettings(cfg, customProviders);
    return;
  }
  const key = normalizeApiKey(cfg.api_key);
  writeModelSettings({ ...cfg, api_key: key || undefined }, customProviders);
  if (cfg.type === 'wenxin') return;
  if (key) setSecureItem(`ai_api_key_${cfg.type}`, key);
  else removeSecureItem(`ai_api_key_${cfg.type}`);
}

/** 加载指定平台独立存储的 API Key */
export function loadProviderKey(type: ModelType): string {
  if (type === 'custom') {
    const config = loadModelConfig();
    return (config.type === 'custom' ? config.api_key : loadCustomProviders()[0]?.api_key) ?? '';
  }
  try {
    return getSecureItem(`ai_api_key_${type}`) ?? '';
  } catch { return ''; }
}

/** 保存指定平台独立存储的 API Key，并在该平台为当前活跃模型时同步更新 modelConfig */
export function saveProviderKey(type: ModelType, key: string): void {
  if (type === 'custom') {
    const { config, customProviders } = readModelSettings();
    const provider = config.type === 'custom'
      ? customProviders.find(item => item.id === config.customProviderId)
      : customProviders[0];
    if (provider) {
      const next = { ...provider, api_key: normalizeApiKey(key) || undefined };
      writeModelSettings(config, upsertCustomProvider(customProviders, next));
    }
    return;
  }
  const current = loadModelConfig();
  if (current.type === type) {
    saveModelConfig({ ...current, api_key: key.trim() || undefined });
  } else if (key.trim()) {
    setSecureItem(`ai_api_key_${type}`, key.trim());
  } else {
    removeSecureItem(`ai_api_key_${type}`);
  }
}

/**
 * 解析增强版 SSE Typed Chunk。
 * 支持旧版 { choices: [{ delta: { content } }] } 和新版 { type: '...', ... }。
 */
export function parseTypedChunk(data: string): SSEChunk | null {
  if (data === '[DONE]') return null;
  try {
    const parsed = JSON.parse(data);
    // 1. 处理新版 Typed Chunk
    if (parsed.type) return parsed as SSEChunk;
    // 2. 处理旧版 OpenAI 格式
    const content = parsed.choices?.[0]?.delta?.content;
    if (typeof content === 'string') return { type: 'content', content };
  } catch { /* ignore */ }
  return null;
}

export function parseChunk(data: string): string {
  const typed = parseTypedChunk(data);
  return typed?.type === 'content' ? typed.content : '';
}

// ── UI 组件 ────────────────────────────────────────────────────────────────────

/**
 * 思考过程显示组件。
 * 支持：实时流式显示（done=false 时显示 spinner）、手动折叠/展开、完成后默认折叠。
 */
export function ThinkingBlock({ content, done }: { content: string; done?: boolean }) {
  const [expanded, setExpanded] = useState(!done); // 正在流式输出时默认展开

  if (!content && !done) return null;

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-border bg-muted/30">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center justify-between px-3 py-1.5 hover:bg-muted/50 transition-colors"
      >
        <div className="flex items-center gap-2 text-[10px] font-medium text-muted-foreground select-none uppercase tracking-wider">
          {done ? <BrainCircuit className="w-3 h-3 text-primary" /> : <Loader2 className="w-3 h-3 animate-spin text-primary" />}
          <span>{done ? i18n.t('已完成思考') : i18n.t('正在思考...')}</span>
        </div>
        {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
      </button>

      {expanded && (
        <div className="px-3 pb-3">
          {/* 使用 max-height + 滚动，避免过长的思考过程占用过多垂直空间 */}
          <div className="max-h-[200px] overflow-y-auto text-[11px] text-muted-foreground leading-relaxed italic whitespace-pre-wrap border-t border-border pt-2 scrollbar-thin">
            {content}
            {!done && <span className="inline-block w-1 h-3 ml-1 bg-primary/50 animate-pulse" />}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Markdown 渲染 ────────────────────────────────────────────────────────────────

/**
 * 渲染 Markdown 为 React 节点。
 * 修复：
 * - 代码块内容用 JSX 文本节点渲染，避免任何编码/转义导致的乱码
 * - 所有文本强制 break-words + whitespace-pre-wrap，防止超出视口
 * - 支持 # / ## / ### 标题、有序/无序列表、粗体、行内代码
 */
export function renderMarkdown(text: string, onApplyDiff?: (filePath: string, diff: string) => void): React.ReactNode {
  if (!text) return null;
  const lines = text.split('\n');
  const result: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  const renderInline = (raw: string, baseKey: number): React.ReactNode[] => {
    const segs = raw.split(/(`[^`]*`|\*\*[^*]+\*\*)/g);
    return segs.map((seg, si) => {
      if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4)
        return <strong key={`${baseKey}-b${si}`} className="font-semibold">{seg.slice(2, -2)}</strong>;
      if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2)
        return <code key={`${baseKey}-c${si}`} className="bg-muted px-1 py-0.5 rounded text-[11px] font-mono break-all">{seg.slice(1, -1)}</code>;
      return seg || null;
    });
  };

  while (i < lines.length) {
    const line = lines[i];

    // ── 代码块 ──────────────────────────────────────────────────────
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim().toLowerCase();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      const codeText = codeLines.join('\n');

      // diff / patch 语言 → DiffBlock 高亮渲染
      if (lang === 'diff' || lang === 'patch') {
        result.push(
          <div key={key++} className="my-2 min-w-0 w-full">
            <DiffBlock raw={codeText} onApply={onApplyDiff} />
          </div>
        );
        i++; continue;
      }

      result.push(
        <CodeBlock key={key++} code={codeText} lang={lang} />
      );
      i++; continue;
    }

    // ── 标题 ─────────────────────────────────────────────────────────
    if (line.startsWith('# ')) {
      result.push(<h1 key={key++} className="text-lg font-bold mt-4 mb-1.5 break-words text-balance">{line.slice(2)}</h1>);
      i++; continue;
    }
    if (line.startsWith('## ')) {
      result.push(<h2 key={key++} className="text-base font-semibold mt-3 mb-1 break-words text-balance">{line.slice(3)}</h2>);
      i++; continue;
    }
    if (line.startsWith('### ')) {
      result.push(<h3 key={key++} className="text-sm font-semibold mt-2.5 mb-1 break-words text-balance">{line.slice(4)}</h3>);
      i++; continue;
    }

    // ── 无序列表（含 GFM checkbox） ────────────────────────────────────
    if (/^[-*+] /.test(line)) {
      // 连续收集同级列表项（保留缩进行作为子内容）
      const listItems: Array<{ text: string; checked: boolean | null; indent: string }> = [];
      while (i < lines.length && (/^[-*+] /.test(lines[i]) || /^ {2,}/.test(lines[i]))) {
        const l = lines[i];
        if (/^[-*+] /.test(l)) {
          const body = l.slice(2);
          if (/^\[[ xX]\] /.test(body)) {
            listItems.push({ text: body.slice(4), checked: body[1] !== ' ', indent: '' });
          } else {
            listItems.push({ text: body, checked: null, indent: '' });
          }
        } else {
          // 缩进子行：追加到上一项
          if (listItems.length > 0) {
            listItems[listItems.length - 1].text += '\n' + l.trimStart();
          }
        }
        i++;
      }
      result.push(
        <ul key={key++} className="my-1.5 space-y-0.5 pl-2">
          {listItems.map((item, li) => (
            item.checked !== null ? (
              <li key={li} className="flex items-start gap-2 text-sm break-words">
                <span className={`mt-[3px] shrink-0 w-3.5 h-3.5 rounded border flex items-center justify-center text-[9px] ${item.checked ? 'bg-primary border-primary text-primary-foreground' : 'border-muted-foreground/50'}`}>
                  {item.checked && '✓'}
                </span>
                <span className={`min-w-0 break-words ${item.checked ? 'line-through text-muted-foreground' : ''}`}>
                  {renderInline(item.text, key * 100 + li)}
                </span>
              </li>
            ) : (
              <li key={li} className="flex gap-1.5 text-sm break-words">
                <span className="text-primary mt-[3px] shrink-0">•</span>
                <span className="min-w-0 break-words">{renderInline(item.text, key * 100 + li)}</span>
              </li>
            )
          ))}
        </ul>
      );
      continue;
    }

    // ── 有序列表 ─────────────────────────────────────────────────────
    if (/^\d+\. /.test(line)) {
      const listItems: Array<{ n: number; text: string }> = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) {
        const m = lines[i].match(/^(\d+)\. (.*)/);
        if (m) listItems.push({ n: parseInt(m[1]), text: m[2] });
        i++;
      }
      result.push(
        <ol key={key++} className="my-1.5 space-y-0.5 pl-4">
          {listItems.map((item, li) => (
            <li key={li} className="flex gap-1.5 text-sm break-words">
              <span className="text-primary shrink-0 font-mono text-xs mt-[3px]">{item.n}.</span>
              <span className="min-w-0 break-words">{renderInline(item.text, key * 100 + li)}</span>
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // ── 分隔线 ───────────────────────────────────────────────────────
    if (/^---+$/.test(line.trim())) {
      result.push(<hr key={key++} className="my-2 border-border" />);
      i++; continue;
    }

    // ── 空行 ─────────────────────────────────────────────────────────
    if (line.trim() === '') {
      if (result.length > 0) result.push(<div key={key++} className="h-1" />);
      i++; continue;
    }

    // ── 普通段落 ─────────────────────────────────────────────────────
    result.push(
      <p key={key++} className="text-sm leading-relaxed break-words min-w-0 text-pretty">
        {renderInline(line, key)}
      </p>
    );
    i++;
  }
  /* overflow-hidden 约束整个 markdown 区域宽度，让内层代码块的 overflow-x-auto 在气泡边界内滚动 */
  return <div className="flex flex-col gap-0.5 min-w-0 w-full overflow-hidden">{result}</div>;
}

// ── 模型专属头像组件 ────────────────────────────────────────────────────────────
export function ModelAvatar({ modelDef, size = 'sm' }: { modelDef: ModelDef; size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'w-7 h-7' : 'w-9 h-9';
  const iconDim = size === 'sm' ? 'w-5 h-5' : 'w-6 h-6';

  if (modelDef.Icon) {
    const Icon = modelDef.Icon;
    return (
      <div className={cn('rounded-full flex items-center justify-center shrink-0 select-none bg-background', dim)}>
        <Icon className={iconDim} />
      </div>
    );
  }

  // 兜底：渐变文字头像
  return (
    <div
      className={cn(
        'rounded-full flex items-center justify-center shrink-0 font-bold text-white shadow-sm select-none',
        size === 'sm' ? `${dim} text-[11px]` : `${dim} text-xs`,
      )}
      style={{ background: `linear-gradient(135deg, ${modelDef.avatarFrom}, ${modelDef.avatarTo})` }}
    >
      {modelDef.avatarText}
    </div>
  );
}
