import type { ChatThread } from '../../chat/types';
import { api } from '../api';
import { chatLink, keepsChat, keptChat } from './chat-kept';
import { conversationPreferences } from '../components/conversation-preferences';
import { readPreference, writePreference } from '../preferences';

const LAST = 'lumen.lastChat';
// A draft link is usable only in the tab that just created it.
let activeDraft: string | undefined;

export function openDraft(id: string) {
  activeDraft = id;
  return chatLink(id, true);
}

export function ownsDraft(id: string) {
  return activeDraft === id || keepsChat(id);
}

export function leaveDraft(id: string) {
  if (activeDraft === id) activeDraft = undefined;
  void api('/api/chat/' + encodeURIComponent(id) + '/draft', { method: 'DELETE' }).catch(() => {
    // Disconnected clients leave only bounded, process-local metadata.
  });
}

export function rememberConversation(thread: string) {
  writePreference(LAST, thread);
  if (activeDraft === thread) activeDraft = undefined;
}

export async function openChatEntry(signal: AbortSignal) {
  const unseen = keptChat();
  if (unseen) return unseen;
  const resume = conversationPreferences().opening === 'last';
  const stored = resume ? readPreference(LAST) : null;
  const last = stored && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(stored) ? stored : null;
  try {
    const thread = await api<ChatThread & { draft?: true }>('/api/chat/open', { method: 'POST', body: { resume, last, blank: null }, signal });
    return thread.draft ? openDraft(thread.id) : thread.id;
  } catch {
    // Keep the list and explicit New chat action available if automatic opening failed.
    return undefined;
  }
}
