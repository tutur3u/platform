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

  it('says that a comment on a shared result reaches the family at once', () => {
    show({ release_state: 'published', feedback: 'Well done.' });
    expect(screen.queryByText('comment.shared_hint')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /comment\.edit_for/ }));
    expect(screen.getByText('comment.shared_hint')).toBeTruthy();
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

  it('is only read by staff who cannot change scores', () => {
    show({ feedback: 'Well done.' }, false);
    expect(screen.getByText('Well done.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
