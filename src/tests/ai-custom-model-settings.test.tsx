import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { loadCustomModelSettings, loadCustomProviders, loadModelConfig, saveModelConfig } from '@/components/ai/aiUtils';
import { ConfirmDialogHost } from '@/components/ui/confirm-dialog';
import i18n from '@/i18n';
import AiSettingsPage from '@/pages/AiSettingsPage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { login: 'octocat' } }),
}));

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

function renderSettings() {
  return render(
    <MemoryRouter initialEntries={['/ai-settings/model']}>
      <Routes>
        <Route path="/ai-settings/:section?" element={<AiSettingsPage />} />
      </Routes>
      <ConfirmDialogHost />
    </MemoryRouter>,
  );
}

it('saves multiple fetched and manual models and keeps them after a refresh error', async () => {
  saveModelConfig({ type: 'custom', endpoint: 'https://api.runcomputer.id/v1', api_key: 'fake-key', model: 'default' });
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'model-a' }, { id: 'model-b', name: 'Model B' }] }))
    .mockRejectedValueOnce(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', request);
  renderSettings();
  fireEvent.click(screen.getByRole('button', {
    name: i18n.t('编辑接口 {{name}}', { name: i18n.t('自定义接口') }),
  }));

  fireEvent.click(screen.getByRole('button', { name: i18n.t('拉取模型') }));
  expect(await screen.findByRole('button', { name: 'model-a' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: /model-b/ }));
  const manual = screen.getByRole('textbox', { name: i18n.t('添加模型 ID，可用逗号分隔') });
  fireEvent.change(manual, { target: { value: 'manual-a, manual-b' } });
  fireEvent.keyDown(manual, { key: 'Enter' });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('拉取模型') }));
  await screen.findByRole('alert');
  expect(screen.getByRole('button', { name: /model-b/ })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: i18n.t('保存') }));

  await waitFor(() => expect(loadModelConfig()).toMatchObject({
    model: 'model-b',
    customModels: [{ id: 'model-a', name: 'model-a' }, { id: 'model-b', name: 'Model B' }],
    manualModels: ['manual-a', 'manual-b'],
  }));
  saveModelConfig({ type: 'openai', api_key: 'different-key' });
  expect(loadCustomModelSettings(loadModelConfig())).toMatchObject({
    model: 'model-b', manualModels: ['manual-a', 'manual-b'],
    customModels: [{ id: 'model-a', name: 'model-a' }, { id: 'model-b', name: 'Model B' }],
  });
});

it('drops the old model catalog when the endpoint is changed before saving', async () => {
  saveModelConfig({
    type: 'custom', endpoint: 'https://old.example/v1', model: 'old-model',
    customModels: [{ id: 'old-model', name: 'Old model' }],
  });
  renderSettings();
  fireEvent.click(screen.getByRole('button', {
    name: i18n.t('编辑接口 {{name}}', { name: i18n.t('自定义接口') }),
  }));
  fireEvent.change(screen.getByRole('textbox', { name: i18n.t('接口地址') }), {
    target: { value: 'https://new.example/v1/models' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: i18n.t('默认模型') }), { target: { value: 'new-model' } });
  const list = screen.getByRole('list');
  expect(within(list).queryByText('old-model')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: i18n.t('保存') }));
  await waitFor(() => expect(loadModelConfig()).toMatchObject({
    endpoint: 'https://new.example/v1', model: 'new-model',
  }));
  expect(loadModelConfig().customModels).toBeUndefined();
});

it('adds an independent interface, keeps it after reopening settings and manages it from the list', async () => {
  saveModelConfig({
    type: 'custom', endpoint: 'https://first.example/v1', model: 'shared-model', api_key: 'first-key',
    manualModels: ['first-only'], supportsTools: true,
  });
  const page = renderSettings();

  fireEvent.click(screen.getByRole('button', { name: i18n.t('添加自定义接口') }));
  const key = screen.getByRole('textbox', { name: 'API Key' });
  expect(key).toHaveValue('');
  const endpoint = screen.getByRole('textbox', { name: i18n.t('接口地址') });
  expect(endpoint).toHaveValue('');
  expect(screen.getByRole('switch', { name: i18n.t('支持工具') })).toHaveAttribute('aria-checked', 'false');
  fireEvent.change(screen.getByRole('textbox', { name: i18n.t('接口名称') }), { target: { value: 'Second API' } });
  fireEvent.change(endpoint, { target: { value: 'https://second.example/v1/chat/completions' } });
  fireEvent.change(key, { target: { value: 'second-key' } });
  fireEvent.change(screen.getByRole('textbox', { name: i18n.t('默认模型') }), { target: { value: 'shared-model' } });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('保存') }));

  expect(screen.getByText('https://first.example/v1')).toBeVisible();
  expect(screen.getByText('https://second.example/v1')).toBeVisible();
  expect(loadModelConfig().api_key).toBe('first-key');
  expect(loadCustomProviders()).toMatchObject([
    { api_key: 'first-key', manualModels: ['first-only'], supportsTools: true },
    { name: 'Second API', endpoint: 'https://second.example/v1', api_key: 'second-key', model: 'shared-model' },
  ]);

  page.unmount();
  renderSettings();
  const editSecond = screen.getByRole('button', { name: i18n.t('编辑接口 {{name}}', { name: 'Second API' }) });
  fireEvent.click(editSecond);
  expect(screen.getByRole('textbox', { name: 'API Key' })).toHaveValue('second-key');
  expect(screen.queryByText('first-only')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: i18n.t('取消') }));

  fireEvent.click(screen.getByRole('button', { name: i18n.t('将 {{name}} 设为默认', { name: 'Second API' }) }));
  expect(loadModelConfig()).toMatchObject({ endpoint: 'https://second.example/v1', api_key: 'second-key' });

  fireEvent.click(screen.getByRole('button', { name: i18n.t('删除接口 {{name}}', { name: i18n.t('自定义接口') }) }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: i18n.t('删除') }));
  await waitFor(() => expect(loadCustomProviders()).toHaveLength(1));
  expect(screen.queryByText('https://first.example/v1')).toBeNull();
  expect(screen.getByText('Second API')).toBeVisible();
});
