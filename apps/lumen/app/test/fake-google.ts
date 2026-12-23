import type { Fetch } from '../src/net/pinned-fetch';

export const HOST = 'generativelanguage.googleapis.com';

interface Sent { url: string; model: string; key: string | null; redirect?: string; texts: string[]; requests: Record<string, unknown>[]; body: string }
type Reply = (sent: Sent, signal: AbortSignal) => Response | Promise<Response>;

/** Numbers that are closer the more words two texts share, so a search has something to find. What the task is called does not count. */
export function wordVector(text: string, size = 768) {
  const vector = new Array<number>(size).fill(0);
  for (const word of text.replace(/^(task: [^|]*\| query: |title: none \| text: )/, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) vector[Bun.hash.crc32(word) % size]! += 1;
  vector[0]! += 0.01;
  return vector;
}

export const vectorsFor = ({ texts }: Sent, size = 768) => Response.json({
  embeddings: texts.map((text) => ({ values: wordVector(text, size) })),
  usageMetadata: { promptTokenCount: texts.length * 100 },
});

/** A pretend Google. Nothing in these tests reaches the internet, and any other address fails the test that asked for it. */
export function fakeGoogle(reply: Reply = (sent) => vectorsFor(sent)) {
  const sent: Sent[] = [];
  const google = { sent, reply, texts: () => sent.flatMap((item) => item.texts) };
  const fetch: Fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.host !== HOST) throw new Error(`Unexpected address ${url.host}`);
    const body = String(init?.body);
    const { requests } = JSON.parse(body) as { requests: { model: string; content: { parts: { text: string }[] } }[] };
    const item: Sent = {
      url: url.href, model: requests[0]!.model, key: new Headers(init?.headers).get('x-goog-api-key'), redirect: init?.redirect,
      texts: requests.map(({ content }) => content.parts[0]!.text), requests: requests as unknown as Record<string, unknown>[], body,
    };
    sent.push(item);
    return google.reply(item, init!.signal!);
  };
  return Object.assign(google, { fetch });
}
