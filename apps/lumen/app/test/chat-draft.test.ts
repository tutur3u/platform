import { expect, test } from 'bun:test';
import { ApiError } from '../src/ui/api';
import { deleteConversation, composerDestination, needsStudioReview, recoverStaleSend, retainedStudio } from '../src/ui/chat-api';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';

const failed = {
  id: 'outgoing', question: 'My question', provider: 'fixture', model: 'small',
  phase: 'sending' as const, text: '', replace: 'original',
};
const submitted = { text: '  My question  ', quote: 'Quoted text', editing: 'original' };

test('a conflict restores the original draft including whitespace, quote and edit target', () => {
  const state = recoverStaleSend({ draft: { text: '' }, failures: [] }, submitted, failed);
  expect(state).toEqual({ draft: submitted, failures: [] });
});

test('typing or quoting a follow-up keeps both drafts available on conflict', () => {
  for (const draft of [{ text: 'New draft' }, { text: '', quote: 'New quote' }, { text: '', editing: 'other' }]) {
    const state = recoverStaleSend({ draft, failures: [] }, submitted, failed);
    expect(state).toEqual({ draft, failures: [failed] });
  }
  expect(recoverStaleSend({ draft: submitted, failures: [] }, undefined, failed)).toEqual({
    draft: submitted, failures: [failed],
  });
});

test('both conflict messages have English and Vietnamese recovery instructions', () => {
  for (const key of ['error.chat_stale', 'error.chat_studio_stale'] as const) {
    expect(en[key]).toContain('Review');
    expect(vi[key]).toContain('xem lại');
  }
});

test('a background refresh cannot approve a same-count swap or a revised memory', () => {
  const reviewed = [{ id: 'X', updatedAt: 1 }];
  const replacement = [{ id: 'Y', updatedAt: 1 }];
  expect(needsStudioReview(reviewed, replacement)).toBe(true);
  expect(needsStudioReview(reviewed, [{ id: 'X', updatedAt: 2 }])).toBe(true);
  expect(needsStudioReview(reviewed, [...reviewed, ...replacement])).toBe(true);
  expect(needsStudioReview(replacement, replacement)).toBe(false);
  expect(needsStudioReview(reviewed, [])).toBe(false);
  const revoked = retainedStudio(reviewed, []);
  expect(needsStudioReview(revoked, reviewed)).toBe(true);
  expect(retainedStudio(reviewed, [...reviewed])).toBe(reviewed);
});

test('only a deliberate provider and model change can redirect the open composer', () => {
  const local = { provider: 'ollama', model: 'local-only' };
  const remote = { provider: 'cloud', model: 'hosted' };
  expect(composerDestination(local, { pinned: true })).toBe(local);
  expect(composerDestination(local, { title: 'New name' })).toBe(local);
  for (const model of [null, '']) {
    const pending = composerDestination(remote, { provider: 'ollama', model });
    expect(pending).toEqual({ provider: 'ollama', model: '' });
    expect(composerDestination(pending, { pinned: true })).toBe(pending);
    expect(composerDestination(pending, local)).toEqual(local);
  }
  expect(composerDestination(local, remote)).toEqual(remote);
});

test('deleting an already removed conversation completes without masking other failures', async () => {
  const fail = (code: string) => async (): Promise<never> => { throw new ApiError(code); };
  await expect(deleteConversation('chat', fail('not_found'))).resolves.toBeUndefined();
  await expect(deleteConversation('chat', fail('offline'))).rejects.toThrow('offline');
  await expect(deleteConversation('chat', fail('unauthorized'))).rejects.toThrow('unauthorized');
});
