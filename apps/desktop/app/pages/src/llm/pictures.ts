import type { ModelMessage } from 'ai';
import type { ModelMessage as LocalMessage } from '@tanstack/ai';
import type { TextInput } from '../generate/types';

type Pictures = TextInput['pictures'];

/** Behind the words of the last message, so everything before them stays as it was in the last request. */
export function withPictures(messages: ModelMessage[], pictures: Pictures): ModelMessage[] {
  const last = messages.at(-1);
  if (!pictures?.length || last?.role !== 'user') return messages;
  const words = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content;
  return [...messages.slice(0, -1), { ...last, content: [...words, ...pictures.map(({ mime, data }, index) => ({ type: 'file' as const, mediaType: mime, data, ...(mime === 'application/pdf' ? { filename: `file-${index + 1}.pdf` } : {}) }))] }];
}

/** The same for a server on this computer or the network. */
export function localMessages({ messages, pictures }: Pick<TextInput, 'messages' | 'pictures'>): LocalMessage[] {
  const last = messages.at(-1);
  if (!pictures?.length || last?.role !== 'user') return messages;
  return [...messages.slice(0, -1), { role: 'user', content: [
    { type: 'text', content: last.content },
    ...pictures.filter(({ mime }) => mime.startsWith('image/')).map(({ mime, data }) => ({ type: 'image' as const, source: { type: 'data' as const, value: data.toBase64(), mimeType: mime } })),
  ] }];
}
