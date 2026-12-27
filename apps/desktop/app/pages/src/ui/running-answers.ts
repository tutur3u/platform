import type { QueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { RunningAnswer } from '../chat/types';
import type { Held } from '../workspaces/held';
import { api } from './api';
import { chatSession, forgetUnread, heldSession, knowsRun, type Outcome, unreadNow } from './components/conversation-session';
import { excerpt } from './components/conversation-text';
import { chatLink } from './lib/chat-kept';
import { requests } from './request-activity';
import { speaking } from './spoken';

declare global { interface Window { lumenAnswering?: () => Promise<boolean>; lumenOccupied?: () => Promise<boolean> } }

/** What the start of the page waits for at most. */
const START_MS = 1_000;

export interface Note { title: string; description: string; open: () => void; failed: boolean }
export interface Notes { words: (key: 'conversation.replyReady' | 'conversation.openChat') => string; error: (error: unknown) => string; open: (thread: string) => void }

/**
 * Lumen writes answers whether or not a page is open. This finds those that are being written, and those that ended
 * while nobody looked, and shows them in their chats again. It only watches: no question is ever sent from here.
 */
export async function findAnswers(client: QueryClient, notes: Notes, request: typeof api = api) {
  const marked = [...unreadNow()];
  const list = await request<RunningAnswer[]>('/api/answers').catch(() => undefined);
  if (!Array.isArray(list)) return;
  // Lumen holds an answer until somebody has read it, here or in another window.
  forgetUnread(marked.filter((id) => !list.some(({ chat }) => chat === id)));
  let fresh = false;
  for (const answer of list) {
    if (knowsRun(answer.run) || heldSession(answer.chat)?.busy) continue;
    const session = chatSession(answer.chat);
    if (answer.state === 'done') {
      session.foundUnread();
      fresh = true;
    } else void session.join(client, answer).then((outcome) => { if (outcome && !session.viewed) say(outcome, answer, notes); });
  }
  // An answer from another window is in its chat already.
  if (fresh) void client.invalidateQueries({ queryKey: ['chats'] });
}

/** The reader is somewhere else: said once, with the way back. */
function say(outcome: Outcome, { chat, question, draft }: RunningAnswer, { words, error, open }: Notes) {
  const failure = outcome.state === 'done' ? undefined : outcome.error;
  if (outcome.state !== 'done' && failure === undefined) return;
  const back = { description: excerpt(question, 80), action: { label: words('conversation.openChat'), onClick: () => open(chatLink(chat, draft && failure !== undefined)) } };
  if (failure === undefined) toast(words('conversation.replyReady'), back);
  else toast.error(error(failure), back);
}

/** Before the first page is shown, so that a chat whose first answer is still being written opens again. */
export async function followAnswers(client: QueryClient, notes: Notes) {
  // The app asks before it quits or restarts. Of every project, as Lumen writes them all.
  window.lumenAnswering = async () => (await api<Held[]>('/api/held')).some(({ why }) => why === 'answering');
  // A restart that had to wait asks this as well, as the person has gone on meanwhile: Talk, Dictate, an import or a question on its way.
  // What Lumen reads by itself in the background does not count. It goes on after the restart.
  window.lumenOccupied = async () => speaking() || Boolean(document.querySelector('[data-working]:not([data-dictation])')) || client.isMutating() > 0 || requests.running() || await window.lumenAnswering!();
  // Another window of the same project can have asked meanwhile.
  const look = () => { if (document.visibilityState === 'visible') void findAnswers(client, notes); };
  window.addEventListener('focus', look);
  document.addEventListener('visibilitychange', look);
  await Promise.race([findAnswers(client, notes), new Promise((resolve) => setTimeout(resolve, START_MS))]);
}
