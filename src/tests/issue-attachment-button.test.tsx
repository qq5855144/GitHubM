import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import IssueAttachmentButton from '@/components/issues/IssueAttachmentButton';
import i18n from '@/i18n';
import { createFileContent, getRepo } from '@/services/github';

vi.mock('@/services/github', () => ({ createFileContent: vi.fn(), getToken: () => 'test-token', getRepo: vi.fn() }));

const webUrl = 'https://github.com/octocat/demo/issues/7#issue-comment-box';

function selectAttachment(canWrite: boolean) {
  vi.mocked(getRepo).mockResolvedValue({
    default_branch: 'main',
    permissions: { push: canWrite, pull: true, admin: false },
  } as Awaited<ReturnType<typeof getRepo>>);
  const onInsert = vi.fn();
  const onUploadingChange = vi.fn();
  const view = render(<IssueAttachmentButton
    owner="octocat" repo="demo" webUrl={webUrl} onInsert={onInsert} onUploadingChange={onUploadingChange}
  />);
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.change(view.container.querySelector('input')!, {
    target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] },
  });
  return { onInsert, onUploadingChange };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

it('uploads attachments and inserts Markdown without a confirmation dialog', async () => {
  const { onInsert, onUploadingChange } = selectAttachment(true);
  await waitFor(() => expect(onInsert).toHaveBeenCalledWith(
    expect.stringMatching(/^!\[photo\.png\]\(https:\/\/raw\.githubusercontent\.com\/.+-photo\.png\)$/),
  ));
  expect(createFileContent).toHaveBeenCalledOnce();
  expect(onUploadingChange.mock.calls).toEqual([[true], [false]]);
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('shows the GitHub upload link in a dialog when the user cannot write', async () => {
  const { onInsert } = selectAttachment(false);
  expect(await screen.findByRole('alertdialog')).toHaveAccessibleName(i18n.t('没有附件上传权限'));
  expect(screen.getByRole('link', { name: i18n.t('在 GitHub 网页上传附件') })).toHaveAttribute('href', webUrl);
  expect(createFileContent).not.toHaveBeenCalled();
  expect(onInsert).not.toHaveBeenCalled();
});

it('shows ordinary failures as a toast', async () => {
  vi.mocked(createFileContent).mockRejectedValueOnce(new Error('network unavailable'));
  const uploadError = vi.spyOn(toast, 'error').mockImplementation(() => 'test');
  const { onInsert } = selectAttachment(true);
  await waitFor(() => expect(uploadError).toHaveBeenCalledWith('photo.png：network unavailable'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(onInsert).not.toHaveBeenCalled();
});
