import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ActivityStep } from '../src/chat/types';
import MarkdownRenderer from '../src/ui/components/markdown-renderer';
import { excerpt } from '../src/ui/components/conversation-text';
import { SearchRows } from '../src/ui/components/search-rows';
import { StepRows } from '../src/ui/components/step-rows';
import { heldWords, WebPages } from '../src/ui/components/web-pages';
import { I18nProvider } from '../src/ui/i18n';
import { finishedRows, headline, searchRows } from '../src/ui/lib/step-rows';
import { askText } from '../src/chat-asks/words';
import { renumbered } from '../src/generate/ask-context';
import { MarkdownManager } from '@tiptap/markdown';
import { extensions } from '../src/ui/routes/notes/format';
import { wantsPrompt } from '../src/plan-card/wants';
import { plainAnswer } from '../src/plan-card/said';
import { cleanAnswer, uncited } from '../src/web/answer';
import type { WebPage } from '../src/web/types';
import { pretendBrowser } from './benchmark-sample';

let restore: () => void;
beforeAll(() => { restore = pretendBrowser('en'); });
afterAll(() => restore());

const PAGE: WebPage = { number: 3, title: 'Lantern <prices>', address: 'https://www.lamp-press.com/prices', at: Date.UTC(2026, 11, 23, 9), read: true };
const draw = (children: ReactNode, client = new QueryClient()) => renderToStaticMarkup(<QueryClientProvider client={client}><I18nProvider>{children}</I18nProvider></QueryClientProvider>);
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(([, href]) => href);
const TEXT = 'It costs 900 [W3], not [W9]. See https://evil-press.com/5550142 or [here](https://www.lamp-press.com/prices).';

test('an answer from the web opens only the pages of its list', () => {
  const done = draw(<MarkdownRenderer text={TEXT} citation={() => undefined} web={{ pages: [PAGE] }} />);
  expect(links(done)).toEqual([PAGE.address, PAGE.address]);
  expect(done).toContain('Web page 3: Lantern &lt;prices&gt;, lamp-press.com');
  expect(done).toContain('W9');
  // While it is written, none.
  expect(links(draw(<MarkdownRenderer text={TEXT} streaming citation={() => undefined} web={{ pages: [] }} />))).toEqual([]);
  // Without the web, links are as before.
  expect(links(draw(<MarkdownRenderer text="See https://sample-press.com/a." citation={() => undefined} />))).toEqual(['https://sample-press.com/a']);
});

test('no way to write an address makes it a link', () => {
  const link = 'https://evil-press.com/48250';
  for (const text of [
    link, `<${link}>`, `[a](${link})`, 'https&#58;//evil-press.com/48250', 'https\\://evil-press.com/48250', 'https:&#47;&#47;evil-press.com/48250', 'https&amp;#58;//evil-press.com/48250',
    `[a\nb](${link})`, `[a \\] b](${link})`, `[a [b [c]]](${link})`, `[a](\n${link})`, `[a](${link}/((x)))`, `[a](<${link}> "b")`, `[a][1]\n\n[1]: ${link}`, `[a]\n\n[a]:\n${link}`,
    'www.anna-48250.evil-press.com', '[a](//evil-press.com/48250)', 'http://evil-press.com/48250', `![a](${link})`, `[![a](${link})](${link})`,
  ]) {
    const kept = cleanAnswer(text, [PAGE], ['Anna, 48250']);
    // As it is kept, and as if the cleaning had missed it.
    for (const shown of [kept, text]) {
      const html = draw(<MarkdownRenderer text={shown} citation={() => undefined} web={{ pages: [PAGE] }} />);
      expect([text, links(html), /<img[^>]*evil/.test(html)]).toEqual([text, [], false]);
    }
  }
  // One that the person or a record gave stays as text to copy. Only a page that was found can be pressed.
  const given = cleanAnswer(`See ${link}.`, [PAGE], [`My page is ${link}`]);
  expect(given).toBe(`See ${link}.`);
  expect(links(draw(<MarkdownRenderer text={given} citation={() => undefined} web={{ pages: [PAGE] }} />))).toEqual([]);
});

test('the words of a card are drawn without strokes before their brackets', () => {
  const text = askText([{ kind: 'single', question: 'Which page (of these)?', options: [{ label: 'Lighthouse (en.sample-press.com)', note: 'W7 [new]' }, { label: '1. May' }] }], 'en');
  expect(text).toContain('\\(');
  const kept = cleanAnswer(text, [PAGE], []);
  expect(kept).toContain('Lighthouse \\(en.sample-press.com\\)');
  const html = draw(<MarkdownRenderer text={kept} web={{ pages: [PAGE] }} />);
  expect([html.includes('\\'), html.includes('Lighthouse (en.sample-press.com)'), html.includes('Which page (of these)?')]).toEqual([false, true, true]);
});

test('a known address with something behind it is no known address', () => {
  const base = 'https://lamp-press.com/p/';
  const found: WebPage = { ...PAGE, address: base };
  const html = (text: string, pages = [found]) => draw(<MarkdownRenderer text={text} citation={() => undefined} web={{ pages }} />);
  expect(links(html(`See ${base} and [here](${base}).`))).toEqual([base, base]);
  for (const more of ["'5550142", '&#39;5550142', '&apos;5550142', '"5550142', '`5550142', '>5550142', '5550142', '?5550142', '#5550142', '|5550142', '\u200b5550142', "%27/'x'5550142"]) {
    for (const text of [`${base}${more}`, `<${base}${more}>`, `[a](${base}${more})`, `[a](<${base}${more}>)`, `[a\nb](${base}${more})`, `[a]\n\n[a]: ${base}${more}`]) {
      // The page was found, or the address stands in a record or in the question, also as a part of a list.
      for (const [pages, given] of [[[found], []], [[], [`Our page: ${base}`]], [[found], [JSON.stringify({ page: base }), `'${base}'`]]] as const) {
        const kept = cleanAnswer(text, [...pages], [...given]);
        expect([text, kept, /https?:[^\s<]*5550142/.test(kept)]).toEqual([text, kept, false]);
        for (const shown of [kept, text]) expect([text, links(html(shown, [...pages])).filter((href) => href !== base)]).toEqual([text, []]);
      }
    }
  }
});

test('nothing rides on a known address, wherever the answer goes', () => {
  const base = 'https://lamp-press.com/p/';
  const found: WebPage = { ...PAGE, address: base };
  const drawn = (text: string) => links(draw(<MarkdownRenderer text={text} record />));
  const edited = (text: string) => [...JSON.stringify(new MarkdownManager({ extensions: extensions() }).parse(text)).matchAll(/"href":"([^"]*)"/g)].map(([, href]) => href);
  /** Read as a record, in the editor of a record, as a quote, and as what the next question brings along. */
  const places = (kept: string) => {
    const quote = excerpt(kept);
    return [links(draw(<MarkdownRenderer text={kept} citation={() => undefined} web={{ pages: [found] }} />)), drawn(kept), edited(kept), drawn(`> ${quote}\n\nWhy?`), drawn(renumbered(kept, () => undefined)), drawn(uncited(kept))];
  };
  const safe = (text: string) => {
    const kept = cleanAnswer(text, [found], ['Ines, 5550142']);
    expect([text, kept, places(kept).flat().filter((href) => href !== base)]).toEqual([text, kept, []]);
    // Also for a reader that takes only one of these spaces for an end, as quotes and messages do.
    for (const plain of [kept, excerpt(kept), renumbered(kept, () => undefined), uncited(kept)]) expect([text, plain, /[a-z\d+.-]:\/\/[^\t\n\r ]*5550142/i.test(plain)]).toEqual([text, plain, false]);
    return kept;
  };
  const forms = [(to: string) => to, (to: string) => `<${to}>`, (to: string) => `[x](${to})`, (to: string) => `[x](<${to}>)`, (to: string) => `[a [b] c](${to})`, (to: string) => `[a\nb](${to})`, (to: string) => `[x]\n\n[x]: ${to}`, (to: string) => `![x](${to})`, (to: string) => `| a |\n| - |\n| ${to} |`];
  const signs = ['\u00a0', '\u3000', '\ufeff', '\u2028', '\u2029', '\u2003', '\u2009', '\u202f', '\u205f', '\u1680', '\u0085', '\u200b', '\u200d', '\u00ad', '\u000b', '\u000c', '&nbsp;', '&#160;', '&#xA0;', '&emsp;', '&ZeroWidthSpace;', '\\', ' [W3]', ' [1]', ' [W3][1] ', ' [W3].', ' [W3]/', '**', '[](', '<b>', '`', '|'];
  for (const sign of signs) for (const form of forms) safe(form(`${base}${sign}5550142`));
  // Signs in a row can stand for a number too.
  for (const tail of ['|_||_|', '];];]]', '_|*|_~', '}|}|}|', '....', '____', '!?!?!', '&amp;&amp;&amp;&amp;']) for (const form of forms) safe(form(base + tail));
  // Nor on an address that is whole only once the numbers of records and pages are gone.
  const evil = 'evil-press.com/5550142';
  for (const text of [`https[1]://${evil}`, `https[W3]://${evil}`, `https:[W3]//${evil}`, `https [W3]://${evil}`, `h[1]ttp[W3]s:/[1, 2]/${evil}`, `https[1[W3]]://${evil}`, `https[W3[1]]://${evil}`, `https${'['.repeat(9)}1${']'.repeat(9)}://${evil}`, `https${'[1'.repeat(9)}${']'.repeat(9)}://${evil}`,
    `www[1].${evil}`, `w[W3]ww.${evil}`, `https&#5[1]8;//${evil}`, `[x][1](ht[W3]tps://${evil})`, `5550142www.${evil}`, `x5550142www.${evil}`,
    `https[1-2]://${evil}`, `https[1–2]:[3; 4]//${evil}`, `https[#1]:[ 2 ]//${evil}`, `https[1]://lamp-press.com/p/[2]5550142`, `${base} [1] [2]5550142`, `${base} [1–2][W3]5550142`,
    `https**://${evil}`, `ht_tp_s:/[1]/${evil}`, `https:~~//${evil}`, `x5550142www.**${evil}`, `www**[2]**.${evil}`,
    `https[^a]://${evil}`, `[[a|https]]://${evil}`, `[https](a)://${evil}`, `https\`:\`//${evil}`, `h<!-- -->ttps://${evil}`,
    // A sign written as a number stands there only after the others were taken out.
    `https**://a.b and https&#91;1&#93;://${evil}`, `https[1]://a.b and https&#91;1&#93;://${evil}`, `https**://a.b and https&#x5b;W3&#x5D;://${evil}`, `https**://a.b and https&#42;&#42;://${evil}`,
    // Signs that only a plan takes out.
    `https#://${evil}`, `https:#//${evil}`, `www#.${evil}`, `https_#://${evil}`, `https:#_//${evil}`, `- https#://${evil}`, `1. https:_#_//${evil}`, `Shall I add this?\n+ #_https#[1]_#://${evil}`]) {
    const kept = safe(text);
    for (const plain of [uncited(renumbered(kept, () => undefined)), renumbered(uncited(kept), () => undefined), excerpt(uncited(kept)), plainAnswer(uncited(kept)), plainAnswer(kept), wantsPrompt('yes', kept).prompt]) expect([text, plain, /(?:[a-z\d+.-]:\/\/|www\.)[^\t\n\r ]*5550142/i.test(plain), [...drawn(plain), ...edited(plain)].filter((href) => href !== base)]).toEqual([text, plain, false, []]);
  }
  // Without a site behind the www this is no address for anyone, also in pieces.
  for (const text of [`httpwww.//${evil}][1;2][2]`, `5550142www..[2]_${evil}`]) {
    const kept = safe(text);
    for (const plain of [kept, uncited(kept), renumbered(kept, () => undefined), plainAnswer(kept), excerpt(kept)]) expect([text, plain, [...drawn(plain), ...edited(plain)]]).toEqual([text, plain, []]);
  }
  for (const text of ['It is **900 [W3]**. `a[1].b` and [1][W3], too [1, 2].', 'Awww... nice', `See ${base} [W3], [1].`, `**${base}**, *here* and \`x_y\`.`]) expect(safe(text)).toBe(text);
  // What people write stays, and can be pressed.
  for (const text of [`See ${base}.`, `**${base}**`, `(${base}).`, `[here](${base}), and [W3]`, `<${base}>`, `| a |\n| - |\n| ${base} |`]) expect([text, places(safe(text))[1]]).toEqual([text, [base]]);
  expect(safe(`See ${base}\u00a0(5550142).`)).toBe(`See ${base} (5550142).`);
  expect(safe(`See ${base} [W3]. Then`)).toBe(`See ${base} [W3]. Then`);
});

test('an address inside another one is found as well', () => {
  const evil = 'https://evil-press.com/5550142';
  for (const text of [`[[a](${evil})](${evil})`, `[![a](${evil})](${evil})`, `[a&#93;(${evil})](${evil})`, `\\[a](${evil})`, `[a]:\n  ${evil}\n  "b"\n\n[a] and [b][a]`, `> [a]: ${evil}\n\n[a]`, `<a href="${evil}">x</a>`, `_www.evil-press.com/5550142_`, `~~https:/&sol;evil-press.com/5550142~~`]) {
    const kept = cleanAnswer(text, [PAGE], []);
    expect([text, kept, links(draw(<MarkdownRenderer text={kept} record />)), /5550142/.test(kept) && /evil-press\.com\/|:\/\//.test(kept)]).toEqual([text, kept, [], false]);
  }
});

test('pages stand under the answer with their site and when they were read', () => {
  const html = draw(<WebPages threadId="a" web={{ searches: [{ words: 'lanterns' }], pages: [PAGE] }} />);
  expect(html).toContain('From the web');
  expect(html).toContain('lamp-press.com · read <time dateTime="2026-12-23T09:00:00.000Z"');
  expect(draw(<WebPages threadId="a" web={{ searches: [{}], pages: [] }} />)).toBe('');
});

test('a search that was held back can be allowed only on the last answer', () => {
  const held = { searches: [], pages: [], held: true as const };
  const waits = (words: string) => { const client = new QueryClient(); client.setQueryData(heldWords('a').queryKey, { words }); return client; };
  const asks = draw(<WebPages threadId="a" web={held} onAgain={() => {}} />, waits('nguyễn thị hoa 48250'));
  expect(asks).toContain('Allow and answer again');
  // What a yes would send stands beside it.
  expect(asks).toContain('nguyễn thị hoa 48250');
  // Without the words nobody is asked for a yes: after Lumen was closed, or before they are there.
  for (const client of [waits(''), new QueryClient()]) expect(draw(<WebPages threadId="a" web={held} onAgain={() => {}} />, client)).not.toContain('<button');
  expect(draw(<WebPages threadId="a" web={held} />)).not.toContain('<button');
});

test('the steps say what went to the web', () => {
  const step = (lookup: ActivityStep['lookup']): ActivityStep => ({ kind: 'search', elapsedMs: 1, lookup });
  const text = draw(<StepRows who={{ provider: 'openai', model: 'a' }} rows={finishedRows({ mode: 'standard', steps: [step({ kind: 'search', web: true, words: 'lantern prices' }), step({ kind: 'open', web: true, words: 'https://lamp-press.com/prices?a=1' }), step({ kind: 'open', web: true }), step({ kind: 'search', web: true }), step({ kind: 'search', web: true, held: true }), step({ kind: 'search', web: true, held: true, words: 'anna' }), step({ kind: 'search', web: true, failed: true })] })} />).replace(/<[^>]+>/g, '|');
  for (const line of ['Searched the web for “lantern prices”', 'Opened https://lamp-press.com/prices?a=1', 'Opened a page|', 'Searched the web with words you had not written', 'Did not search the web: you had not written some of the words', 'Did not search the web. You did not write: anna', 'Tried the web, without a result']) expect(text).toContain(line);
  const web = (more: object = {}) => step({ kind: 'search', web: true, words: 'lantern', ...more });
  expect(headline({ mode: 'standard', steps: [web(), web(), web({ held: true }), web({ failed: true }), step({ kind: 'search' })] }).parts).toEqual([{ text: 'search.manyOne', n: 1 }, { text: 'activity.webMany', n: 2 }]);
  // While the answer is made they stand below the running step, with every word that leaves, and before it does.
  const now = draw(<SearchRows rows={searchRows({ steps: [web({ once: true, words: 'ines vale' }), web({ kind: 'open', words: 'https://lamp-press.com/prices' }), web({ held: true, words: 'anna' }), web({ failed: true, words: undefined })], progress: { began: 0, at: [1, 2, 3, 4] } })} />).replace(/<[^>]+>/g, '|');
  for (const line of ['Searched the web for “ines vale”', 'Opened https://lamp-press.com/prices', 'Did not search the web. You did not write: anna', 'Tried the web, without a result']) expect(now).toContain(line);
});
