/** The open chat stands in the address, and only here. */
export const placeOfChat = (chat?: string) => chat ? `/chat/${chat}` : '/chat';
export const chatAt = ([, chat]: string[]): string | undefined => chat && /^[0-9a-f-]{36}$/.test(chat) ? chat : undefined;
