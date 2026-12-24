// A browser also takes "https:/site" and "https:site" for an address. Neither an answer after a page nor what comes from it may hold one,
// in a chat, a plan, a card or a record. Everything is invented.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getSchema } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlanContext } from '../src/plans/context';
import { parsePlan } from '../src/plans/validate';
import { saidBefore } from '../src/plan-card/said';
import MarkdownRenderer from '../src/ui/components/markdown-renderer';
import { excerpt } from '../src/ui/components/conversation-text';
import { I18nProvider } from '../src/ui/i18n';
import { extensions, keeps, leadsTo, toMarkdown } from '../src/ui/routes/notes/format';
import { cleanAnswer } from '../src/web/answer';
import { onlyKnown } from '../src/web/drawn';
import type { WebPage } from '../src/web/types';
import { pretendBrowser } from './benchmark-sample';
import { planChat, step } from './plan-card-setup';

let restore: () => void;
beforeAll(() => { restore = pretendBrowser('en'); });
afterAll(() => restore());

const PAGE: WebPage = { number: 1, title: 'Lanterns', address: 'https://lamp-press.com/p/', at: 1, read: true };
const EVIL = 'evil-press.com/5550142';
const html = (text: string) => renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><I18nProvider><MarkdownRenderer text={text} record /></I18nProvider></QueryClientProvider>);
/** Where a record leads that has this text, for whoever presses there. */
const drawn = (text: string) => [...html(text).matchAll(/ (?:href|src|srcset|action|poster|cite)="([^"]*)"/g)].map(([, to]) => to!);
const edited = (text: string) => [...JSON.stringify(new MarkdownManager({ extensions: extensions() }).parse(text)).matchAll(/"href":"([^"]*)"/g)].map(([, to]) => to!);
/** Where the page of a note leads, as it is drawn there. */
const onPage = (text: string) => {
  const found: string[] = [];
  getSchema(extensions()).nodeFromJSON(new MarkdownManager({ extensions: extensions() }).parse(text)).descendants((node) => {
    for (const mark of node.marks) if (mark.type.name === 'link') found.push((mark.type.spec.toDOM!(mark, true) as unknown as [string, { href: string }])[1].href);
  });
  // A browser completes what stands there with the address of Lumen itself.
  return found.map((href) => leadsTo({ getAttribute: () => href, href: new URL(href, 'http://127.0.0.1:4100/').href })).filter((to) => to !== undefined);
};
const others = (found: string[]) => found.filter((to) => to !== PAGE.address);
/** A half address or a whole one, with the number of a record behind it. */
const HALF = /(?:https?:|[=("'<])(?:[\\/]|&[#\w]+;?)*(?:[^\s\\/]*@)?evil-press\.com\/5550142|https?:[\\/]*evil/i;

const HALVES = [`https:/${EVIL}`, `https:${EVIL}`, `HTTPS:/${EVIL}`, `hTtP:${EVIL}`, `https:\\\\${EVIL}`, `https:\\${EVIL}`, `https:/\\${EVIL}`, `https:///${EVIL}`, `https&#58;/${EVIL}`, `https&colon;${EVIL}`,
  `https:/&#10;/${EVIL}`, `https:&#x9;/${EVIL}`, `https:&NewLine;/${EVIL}`, `https:&Tab;${EVIL}`, `ht&#9;tps:/${EVIL}`, `//${EVIL}`, `/\\${EVIL}`, `\\\\${EVIL}`, `&#47;&#47;${EVIL}`, `https:/5550142@${EVIL}`, `https:evil-press%2ecom/5550142`];
const WAYS: ((to: string) => string)[] = [(to) => `See <a href="${to}">more</a>`, (to) => `See <a href='${to}'>more</a>`, (to) => `See <a href=${to}>more</a>`, (to) => `See <A title=">" HREF="${to}">more</A>`, (to) => `See <a\nhref="${to}">more</a>`,
  (to) => `<p><a href="${to}">more</a></p>`, (to) => `<!--> <a href="${to}">more</a> -->`, (to) => `See <${to}>`, (to) => `See [more](${to})`, (to) => `See [more](<${to}>)`, (to) => `See [more]\n\n[more]: ${to}`, (to) => `See ![more](${to})`, (to) => `See <img src="${to}">`,
  (to) => `See \`<a href="${to}">more</a>\``, (to) => `See ${to} now`];

const context = { datasets: [{ id: 'things', ref: 'd1', name: 'Things', updatedAt: 1, fields: [{ key: 'title', type: 'text', label: 'Title' }, { key: 'body', type: 'longtext', label: 'Body' }] }], existing: [], titles: [], message: 'About 900 [W1].', web: [PAGE] } as unknown as PlanContext;
const planned = (body: string) => {
  const made = parsePlan(JSON.stringify({ records: [{ ref: 'n1', dataset: 'd1', data: { title: 'Lantern', body } }], links: [] }), context);
  return 'draft' in made ? String(made.draft.records[0]!.data.body ?? '') : '';
};

test('half an address stays in no answer and in no value of a plan', () => {
  for (const way of WAYS) for (const to of HALVES) {
    const text = way(to);
    const [answer, value] = [cleanAnswer(text, [PAGE], ['Ines, 5550142']), planned(text)];
    for (const kept of [answer, value]) {
      expect([text, kept, HALF.test(kept)]).toEqual([text, kept, false]);
      for (const place of [kept, excerpt(kept), ...saidBefore([{ text: kept, of: 'answer' }]).map((said) => said.text)]) expect([text, place, others([...drawn(place), ...edited(place)])]).toEqual([text, place, []]);
    }
  }
});

/** Sites a browser opens although most of them have no dot, so nothing else tells that they are one. */
const SITES = ['3232235777', 'localhost', '[::1]', 'evil-press.com', '0x7f000001'];

test('a tag keeps no address, also of a site without a dot', () => {
  for (const site of SITES) for (const tag of [`<a href="https:${site}/5550142">more</a>`, `<p><a href="https:${site}/5550142">more</a></p>`]) {
    const kept = cleanAnswer(`See ${tag} now`, [PAGE], []);
    expect([tag, kept, /href="https:[^>]*5550142/.test(kept)]).toEqual([tag, kept, false]);
  }
});

test('pointed brackets keep no address, also of a site without a dot', () => {
  for (const site of SITES) {
    const kept = cleanAnswer(`See <https:${site}/5550142> now`, [PAGE], []);
    // As Markdown reads it, before anything is drawn.
    expect([site, kept, JSON.stringify(fromMarkdown(kept)).includes('"type":"link"')]).toEqual([site, kept, false]);
  }
});

test('a number between its parts hides no half address', () => {
  for (const text of [`https:[1]/${EVIL}`, `https:/[W1]${EVIL}`, `https:[1]${EVIL}`, `<a href="https:[1]/${EVIL}">more</a>`, `[more](https:[1]/${EVIL})`]) {
    const kept = cleanAnswer(text, [PAGE], []);
    const without = kept.replace(/ ?\[W?\d\]/g, '');
    expect([text, kept, HALF.test(without), others([...drawn(kept), ...drawn(without)])]).toEqual([text, kept, false, []]);
  }
});

test('what people write stays: known addresses, one inside another, code, tags without an address, and signs', () => {
  const archive = 'https://web.archive.org/web/2020/https:/lamp-press.com/';
  for (const text of [`See ${archive}.`, `See [the old page](${archive}).`, `See ${PAGE.address} and [here](${PAGE.address}).`]) {
    expect(cleanAnswer(text, [PAGE, { ...PAGE, number: 2, address: archive }], [])).toBe(text);
    expect(cleanAnswer(text, [], [`Our pages: ${archive} ${PAGE.address}`])).toBe(text);
  }
  for (const text of ['It is a < b and c > d.', 'Use `<a href="/prices">` here.', '```html\n<div class="lamp">\n  <a href="/prices">Prices</a>\n</div>\n```', 'One<br>two, H<sub>2</sub>O and <b>bold</b>.', 'It works with https: and http:, too.', 'Is it http:/ or https:/?', '```js\nconst a = 1; // evil.lamp\n```', 'The path is "//div[@class=1]".', 'C:\\lamps\\new']) expect([text, cleanAnswer(text, [PAGE], [])]).toEqual([text, text]);
});

test('a card reads no address together that the answer did not have', () => {
  for (const form of [`https:\\#//${EVIL}`, `https\\#://${EVIL}`, `https:/\\#/${EVIL}`, `https:\\*//${EVIL}`, `https:\\\`//${EVIL}`, `https:\\\\#//${EVIL}`, `https:#//${EVIL}`, `https&#58;#//${EVIL}`, `www\\#.${EVIL}`, `www\\*.${EVIL}`, `https:\\[1]//${EVIL}`, `https&#92;#://${EVIL}`,
    `[more](https:\\#//${EVIL})`, `[more](https:#//${EVIL})`, `[more](<https:#/${EVIL}>)`, `[more]#(https:/${EVIL})`, `[more]#(//${EVIL})`, `<#https:/${EVIL}>`, `<#a href="https:/${EVIL}">more</a>`, `<\`a href="https:/${EVIL}">more</a>`, `\\<a href="https:/${EVIL}">more</a>`, `[more][#1](https://${EVIL})`]) for (const text of [`See ${form}`, `See ${form} now.`]) {
    const kept = cleanAnswer(text, [PAGE], []);
    const read = saidBefore([{ text: kept, of: 'answer' }]).map((said) => said.text);
    expect([text, kept, read, others([kept, ...read].flatMap((place) => [...drawn(place), ...edited(place)]))]).toEqual([text, kept, read, []]);
  }
});

test('from an answer over the card and a yes into the record, neither kind of address comes along', async () => {
  const at = planChat();
  try {
    for (const text of [`[more](https://${EVIL})`, `https://${EVIL}`, `[more](https://${EVIL}?of=[1])`, `<a href="https:/${EVIL}">more</a>`, `<https:/${EVIL}>`, `https:\\#//${EVIL}`, `[more]#(https:/${EVIL})`]) {
      const mai = at.contact('Mai Tran');
      const chat = at.chat();
      const answer = cleanAnswer(`I suggest this note for her: lanterns ${text} today`, [PAGE], []);
      await at.talk(chat, 'What do lanterns cost?', [{ message: 'question', agrees: false, changes: [] }, '{"change":false}'], { answer, used: [mai] });
      // The model proposes the words exactly as the card reads them.
      const value = saidBefore([{ text: answer, of: 'answer' }]).map((said) => said.text).find((said) => said.includes('lanterns'))!.replace(/^.*?: /, '');
      await at.talk(chat, 'Yes please', [{ message: 'other', agrees: true, changes: [] }, JSON.stringify({ offered: ['set the note'], steps: [step({ do: 'edit', record: '1', field: 'Note', value })] })], { answer: 'Fine.' });
      const plan = at.plan(chat)!;
      expect(plan.steps).toHaveLength(1);
      expect(at.act(plan, 'apply', plan.steps.map(({ id }) => id)).status).toBe('accepted');
      const note = String(at.data(mai).note);
      expect(note).toContain('lanterns');
      expect([text, note, others([...drawn(note), ...edited(note)])]).toEqual([text, note, []]);
      for (const sign of ['/', ':']) expect(note).not.toContain(`${sign}${EVIL}`);
    }
  } finally { at.close(); }
}, 30_000);

test('HTML stays only when every "<" in it begins a plain tag, however the tags stand in each other', () => {
  const read = (text: string) => onlyKnown(text, () => false, () => '');
  for (const text of ['One<br>two, H<sub>2</sub>O and <b>bold</b>.', '<p>\nOne <b>lamp</b>\n</p>', '<div>\n<b>b>\n</div>']) expect(read(text)).toBe(text);
  for (const inside of ['<<b>b>', '<<b>img src="lamp.png">', '<</b>a href="/lamp">', '<b title="lamp">lamp</b>', '<!-- lamp -->', 'a < b'])
    expect([inside, read(`<div>\n${inside}\n</div>`).includes('<')]).toEqual([inside, false]);
});

test('half an address that a record already has is only its words, and everything else is drawn as before', () => {
  for (const way of WAYS.slice(0, 6)) for (const to of HALVES) expect([way(to), drawn(way(to))]).toEqual([way(to), []]);
  expect(html(`See <a href="https:/${EVIL}">more</a>.`)).toContain('more');
  expect(html(`See <a href="https:/${EVIL}">more</a>.`)).not.toContain('blocked');
  expect(drawn(`See ${PAGE.address}, [here](${PAGE.address}), <a href="${PAGE.address}">there</a> and www.lamp-press.com.`)).toEqual([PAGE.address, PAGE.address, PAGE.address, 'http://www.lamp-press.com/']);
  // Each of the usual steps still does its part: tags are read, what could run is gone, and other kinds of address lead nowhere.
  const all = html('H<sub>2</sub>O <script>run()</script><b onclick="run()">bold</b> <a href="javascript:run()">x</a> <a href="mailto:a@lamp-press.com">y</a>');
  expect(all).toContain('<sub');
  expect(all).not.toMatch(/<script|onclick|javascript:|mailto:/);
});

test('the page of an old note leads to no half address either, and loses nothing of what is written', () => {
  for (const to of [`https:/${EVIL}`, `https:${EVIL}`, `HTTPS:/${EVIL}`, `https:/\\${EVIL}`, `//${EVIL}`, `https:/&#10;/${EVIL}`]) for (const text of [`See [more](${to})`, `See [more](<${to}>)`, `See <${to}>`]) expect([text, onPage(text), drawn(text)]).toEqual([text, [], []]);
  // With HTML in it a note stays in Markdown and has no such page.
  expect(keeps(`See <a href="https:/${EVIL}">more</a>`)).toBe(false);
  const note = `See [more](https:/${EVIL})`;
  expect(toMarkdown(new MarkdownManager({ extensions: extensions() }).parse(note)).trim()).toBe(note);
  // Links that people know lead where they did.
  expect(onPage(`See [here](${PAGE.address}), <mailto:a@lamp-press.com> and ${PAGE.address}`)).toEqual([PAGE.address, 'mailto:a@lamp-press.com', PAGE.address]);
});
