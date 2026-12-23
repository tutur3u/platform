import { bubbleDraft, bubbleFiles } from '../bubble';
import { draftedChat, unsentFiles, unsentWords } from '../components/conversation-session';
import { spokenChat, viewsChat } from '../spoken';
import { unsavedNote } from '../window-chat';
import type { Unsent } from './unsaved-work';

/** Messages written but not sent. They live in this window only, whatever page is open. */
export function unsentMessage(): Unsent | undefined {
  if (bubbleDraft() || bubbleFiles().length || unsavedNote()) return { why: 'typing', at: 'bubble' };
  const chat = draftedChat();
  if (chat) return chat.viewed ? { why: 'typing', at: 'page' } : { why: 'typing', at: 'chat', thread: chat.id };
  const spoken = spokenChat();
  // What was said and is not in a message yet waits in its chat too.
  if (spoken) return viewsChat(spoken) ? { why: 'typing', at: 'page' } : { why: 'typing', at: 'chat', thread: spoken };
  return spoken === '' || unsentWords() || unsentFiles().length ? { why: 'typing', at: 'chat' } : undefined;
}
