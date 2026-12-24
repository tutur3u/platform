// A chat that may use the web, with a pretend model and a pretend Firecrawl. Everything is invented.
import { type Body, type Options, type Reply, town } from './lookup-town';

export const QUESTION = 'What do lighthouse lanterns cost today?';
export const web = (query: string) => ({ name: 'search_web', input: { query } });
export const read = (page: string) => ({ name: 'read_web_page', input: { page } });
export const TYPED = { typed: true };

interface Sent { path: string; body: Body; key: string | null }
export async function coast(provider: string, replies: Reply[], options: Options & { on?: boolean; page?: string; /** In place of the pretend Firecrawl. */ reply?: (signal: AbortSignal, init: RequestInit, path: string) => Promise<Response> } = {}) {
  const sent: Sent[] = [];
  const own = await town(provider, replies, { ...options, web: (path, body, key, signal, init) => {
    sent.push({ path, body, key });
    if (options.reply) return options.reply(signal, init, path);
    return Response.json(path === '/v2/search'
      ? { success: true, creditsUsed: 2, data: { web: [{ url: 'https://lamp-press.com/prices', title: 'Lantern prices', description: 'From 900 euros' }] } }
      : { success: true, data: { markdown: options.page ?? 'A lantern costs 900 euros.', metadata: { url: 'https://lamp-press.com/prices', title: 'Lantern prices', statusCode: 200, creditsUsed: 1 } } });
  } });
  if (options.on !== false) await own.request('/api/settings', { values: { 'web.enabled': true } }, 'PUT');
  const status = () => own.request('/api/web') as Promise<{ on: boolean; key: boolean; today: { credits: number } }>;
  return { ...own, sent, status };
}
