import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { loadCustomModelSettings, loadModelConfig, saveModelConfig } from '@/components/ai/aiUtils';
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
  render(
    <MemoryRouter initialEntries={['/ai-settings/model']}>
      <Routes>
        <Route path="/ai-settings/:section?" element={<AiSettingsPage />} />
      </Routes>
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
