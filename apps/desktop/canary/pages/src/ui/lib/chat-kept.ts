/** Chats whose reply is on its way or not seen yet. A draft link stays usable while its chat is here. */
const kept = new Map<string, { draft: boolean }>();

export const keepChat = (id: string, draft: boolean) => { kept.set(id, { draft }); };
export const releaseChat = (id: string) => { kept.delete(id); };
export const keepsChat = (id: string) => kept.has(id);

/** The link of a chat: one without a stored message is still a draft of this window. */
export const chatLink = (id: string, draft: boolean) => draft ? `draft-${id}` : id;

/** The link of a chat this window holds something of. */
export const linkOf = (id: string) => chatLink(id, kept.get(id)?.draft ?? false);

/** Where Chat opens while a reply is unseen: the chat that was asked last. */
export function keptChat() {
  const last = [...kept].at(-1);
  return last && chatLink(last[0], last[1].draft);
}
