import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  metricId,
  mocks,
  previewItem,
  renderWithClient,
  verificationId,
  wsId,
} from './parent-portal-client.fixtures';
import { ExamComment } from './exam-comment';

const onSaved = vi.fn(async () => undefined);

function show(change: Record<string, unknown> = {}, canEdit = true) {
  renderWithClient(
    <ExamComment
      canEdit={canEdit}
      item={{
        ...previewItem({ source_id: metricId, feedback: null, ...change }),
        kind: 'metric',
      }}
      label="Mid-term"
      onSaved={onSaved}
      verificationId={verificationId}
      wsId={wsId}
    />
  );
}

const box = () =>
  screen.getByRole('textbox', {
    name: /comment\.label/,
  }) as HTMLTextAreaElement;
const save = () => screen.getByRole('button', { name: 'comment.save' });

describe('exam comment', () => {
  afterEach(cleanup);
  beforeEach(() => {
    mocks.json.mockReset().mockResolvedValue({ saved: true });
    onSaved.mockClear();
  });

  it('saves a comment on one result', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /comment\.add_for/ }));
    fireEvent.change(box(), { target: { value: 'Careful with spelling.' } });
    fireEvent.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const [path, init] = mocks.json.mock.calls[0] ?? [];
    expect(path).toMatch(new RegExp(`/families/${verificationId}/comments$`));
    expect(JSON.parse(init.body)).toEqual({
      kind: 'metric',
      id: metricId,
      comment: 'Careful with spelling.',
    });
  });

  it('keeps a comment with staff until its grade is shared', () => {
    show({ feedback: 'Well done.' });
    expect(screen.getByText('comment.private')).toBeTruthy();
    expect(screen.getByText('comment.share_first')).toBeTruthy();
    const share = screen.getByRole('button', { name: /comment\.share_for/ });
    expect((share as HTMLButtonElement).disabled).toBe(true);
  });

  it('shares exactly the saved comment, and says what the parent reads until then', async () => {
    show({
      release_state: 'published',
      feedback: 'Better.',
      shared_comment: 'Well done.',
    });
    expect(screen.getByText('comment.edited')).toBeTruthy();
    expect(screen.getByText('Well done.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /comment\.share_for/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(JSON.parse(mocks.json.mock.calls[0]?.[1].body)).toEqual({
      kind: 'metric',
      id: metricId,
      action: 'share',
      comment: 'Better.',
    });
  });

  it('stops sharing one comment', async () => {
    show({
      release_state: 'published',
      feedback: 'Well done.',
      shared_comment: 'Well done.',
    });
    expect(screen.getByText('comment.shared')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /comment\.share_for/ })
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /comment\.stop_for/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(JSON.parse(mocks.json.mock.calls[0]?.[1].body)).toEqual({
      kind: 'metric',
      id: metricId,
      action: 'stop_sharing',
    });
  });

  it('keeps the draft when saving fails', async () => {
    mocks.json.mockRejectedValue(new Error('synthetic'));
    show();
    fireEvent.click(screen.getByRole('button', { name: /comment\.add_for/ }));
    fireEvent.change(box(), { target: { value: 'Draft' } });
    fireEvent.click(save());
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(box().value).toBe('Draft');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('says a colleague must comment for or share with an own family', async () => {
    mocks.toastError.mockReset();
    mocks.json.mockRejectedValue({ status: 403, code: 'own_family' });
    show({ release_state: 'published', feedback: 'Well done.' });
    fireEvent.click(screen.getByRole('button', { name: /comment\.share_for/ }));
    await waitFor(() =>
      expect(mocks.toastError.mock.calls).toEqual([['own_family']])
    );
    cleanup();
    show();
    fireEvent.click(screen.getByRole('button', { name: /comment\.add_for/ }));
    fireEvent.change(box(), { target: { value: 'Draft' } });
    fireEvent.click(save());
    await waitFor(() =>
      expect(mocks.toastError.mock.calls).toEqual([
        ['own_family'],
        ['own_family'],
      ])
    );
  });

  it('is only read by staff who cannot change scores', () => {
    show({ feedback: 'Well done.' }, false);
    expect(screen.getByText('Well done.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
