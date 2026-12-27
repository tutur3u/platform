// Usage: electron test/chat-pictures.mjs OUT, after `bun run build` and
// `bun run build:pages`, on a computer with a screen. Everything is made up,
// and the folder of the app is thrown away. It writes pictures of Chat into
// OUT, in both languages, light and dark.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, nativeTheme } from 'electron';
import { createBarView } from '../dist/main/bar-view.js';
import { KeptText } from '../dist/main/chat/kept-text.js';
import { createChatTable } from '../dist/main/chat/table.js';
import { hasQuestion, isLocked, setLocked } from '../dist/main/lock/state.js';
import { createOwnCalls } from '../dist/main/pages/own-calls.js';
import { createOwnPages } from '../dist/main/pages/own-pages.js';
import { SideLists } from '../dist/main/side/lists.js';
import { SideFrame } from '../dist/main/side/frame.js';
import { stringsFor } from '../dist/main/strings.js';
import { registerOwnScheme } from '../dist/main/this-mac/view.js';

const [out, language] = [process.env.PICTURES, process.env.PICTURE_LANGUAGE];
const idOf = (n) => `${n}`.padStart(8, '0') + '-1111-4111-8111-111111111111';
const HOUR = 3_600_000;
const noon = new Date().setHours(12, 0, 0, 0);
const T = {
  en: {
    titles: [
      'Paper for lanterns outside',
      'Who answers the hall about the lights?',
      'Short text for the spring fair poster',
      'Compare the three van offers',
      'What did we decide about the entrance and the long queue in front of it?',
      'Plan for the open workshop',
      'Colours that stay bright at night',
    ],
    question:
      'Which paper should we use for lanterns that hang outside? Check our notes and the web.',
    answer:
      '**Waxed mulberry paper** suits you best. It lets warm light through and stayed whole in your own rain test [1]. Two makers use it for up to three wet nights [W1, W2].\n\n- **Weight:** 45 g/m² is stiff enough for frames up to 40 cm [W1].\n- **Price:** 38,000 ₫ per sheet, delivered in nine days [2].\n\n### Offers\n\n| Workshop | Delivery | Per sheet |\n| --- | --- | ---: |\n| Hội An | 9 days | 38,000 ₫ |\n| Bắc Ninh | 6 days | 46,000 ₫ |\n\n```js\nconst lanterns = 20;\nconst sheets = lanterns * 2 + 10;\n```',
    second: 'How many sheets for twenty lanterns?',
    short: 'Fifty: two for each lantern and ten to spare [2].',
    records: ['Rain test, October', 'Quote from the paper workshop'],
  },
  vi: {
    titles: [
      'Giấy cho đèn lồng treo ngoài trời',
      'Ai trả lời hội trường về hệ thống đèn chiếu sáng?',
      'Đoạn văn ngắn cho áp phích hội chợ mùa xuân',
      'So sánh ba báo giá thuê xe',
      'Chúng ta đã quyết định gì về lối vào và hàng người chờ rất dài phía trước?',
      'Kế hoạch cho buổi xưởng mở',
      'Những màu vẫn rực rỡ vào ban đêm',
    ],
    question:
      'Nên dùng loại giấy nào cho đèn lồng treo ngoài trời? Hãy xem ghi chú của chúng ta và trên web.',
    answer:
      '**Giấy dó phủ sáp** phù hợp nhất. Giấy cho ánh sáng ấm đi qua và vẫn nguyên vẹn trong lần thử mưa của bạn [1]. Hai xưởng dùng loại này cho tối đa ba đêm mưa [W1, W2].\n\n- **Định lượng:** 45 g/m² đủ cứng cho khung đến 40 cm [W1].\n- **Giá:** 38.000 ₫ mỗi tờ, giao trong chín ngày [2].\n\n### Báo giá\n\n| Xưởng | Giao hàng | Mỗi tờ |\n| --- | --- | ---: |\n| Hội An | 9 ngày | 38.000 ₫ |\n| Bắc Ninh | 6 ngày | 46.000 ₫ |\n\n```js\nconst lanterns = 20;\nconst sheets = lanterns * 2 + 10;\n```',
    second: 'Hai mươi chiếc đèn cần bao nhiêu tờ?',
    short: 'Năm mươi tờ: mỗi chiếc hai tờ và dư mười tờ [2].',
    records: ['Thử mưa, tháng Mười', 'Báo giá của xưởng giấy'],
  },
}[language ?? 'en'];

const model = { provider: 'google', model: 'large-3' };
const markup = '<b>Lanterns</b>';
const chats = T.titles.map((title, at) => ({
  ...{ id: idOf(at + 1), title, pinned: at === 5, ...model, createdAt: 1 },
  updatedAt: noon - [0, 1, 2, 20, 26, 24 * 9, 24 * 30][at] * HOUR,
}));
const pageOf = (number, title, site) => ({
  ...{ number, title, site, address: `https://${site}/lanterns` },
});
const turnOf = (id, question, answer, more = {}) => ({
  ...{ id: idOf(id), question, answer, ...model, createdAt: noon },
  sources: T.records.map((title, at) => ({
    ...{ id: `r${at}`, title, collectionId: 'notes' },
  })),
  ...more,
});
const web = [
  pageOf(1, 'Choosing paper for outdoor lanterns', 'papercraft.example'),
  pageOf(2, 'Three wet nights', 'lanterns.example'),
];
const turns = [
  turnOf(91, T.question, T.answer, { web }),
  turnOf(92, T.second, T.short, { model: 'gemma', provider: 'ollama' }),
];
const models = {
  models: [
    { ...model, label: 'Google', name: 'Gemini', place: 'cloud' },
    {
      ...{ provider: 'ollama', label: 'Ollama', model: 'gemma' },
      ...{ name: 'Gemma', place: 'device' },
    },
    {
      ...{ provider: 'lmstudio', label: 'LM Studio', model: 'qwen' },
      ...{ name: 'Qwen', place: 'unsure' },
    },
  ],
  more: [],
  usual: { ...model, place: 'cloud' },
  search: { place: 'cloud', who: 'Google' },
};
const writing = { chat: idOf(2), run: idOf(80), state: 'writing' };
/** The answer to a changed question. It ends before its first word. */
const FAILS = 82;
let refusal = '';
const webReason =
  language === 'vi'
    ? 'Dự án này đã dùng tìm kiếm web. Để kết quả từ web không đến máy chủ của Tuturuuu, hãy chọn nhà cung cấp khác.'
    : 'This project used web search. To keep web results off Tuturuuu’s servers, choose another provider.';
const searches = [];
const labels = [];
const ANSWERS = {
  'chat.chats': ({ q }) => {
    if (q) searches.push({ person, q });
    return chats.filter(({ title }) => !q || title.includes(q));
  },
  'chat.label': (given) => {
    labels.push(given);
    return chats.find(({ id }) => id === given.chat);
  },
  'chat.chat': ({ chat }) => ({
    thread: { ...chats.find(({ id }) => id === chat), reads: { kind: 'all' } },
    turns: chat === writing.chat ? [] : turns,
    seen: 'a',
  }),
  'chat.models': () => models,
  'chat.running': () => [
    writing,
    { chat: idOf(3), run: idOf(81), state: 'done' },
  ],
  'chat.join': ({ run }) => ({ run }),
  'chat.ask': () => ({ run: idOf(FAILS) }),
  'chat.next': ({ run, after }) => {
    if (run === idOf(FAILS))
      return {
        change: 1,
        state: 'failed',
        code: refusal || 'model_offline',
        text: '',
      };
    if (after) return new Promise(() => {});
    return { change: 1, state: 'writing', text: T.answer.slice(0, 130) };
  },
  'chat.unsent': async ({ chat }) => ({
    ...(await kept.read(idOf(90), chat)),
    since: 0,
  }),
  'chat.keepUnsent': ({ chat, text, whose }) =>
    kept.keep(whose, idOf(90), chat, text),
  'chat.seenAnswer': () => null,
};

async function until(probe, what) {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {
    if (await probe()) return;
    await sleep(50);
  }
  assert.fail(`never: ${what}`);
}

/** The width of the sidebar. */
const SIDE = 208;
let person = 'anna';
const isOpen = () => !isLocked();
const kept = new KeptText({ person: () => person, isOpen });

async function pictures() {
  const window = new BaseWindow({ width: 1336, height: 860, show: true });
  chats.at(-1).title = markup;
  const pages = createOwnPages({
    side: new SideLists(),
    ...{ apps: ['chat', 'tools'], colour: '#fffbfa', openLink() {} },
    calls: createOwnCalls(
      [
        {
          names: Object.keys(ANSWERS),
          run: async (name, value) => ({
            ok: true,
            value:
              name === 'chat.ask' && refusal === 'immediate'
                ? { code: 'web_ours' }
                : { value: await ANSWERS[name](value ?? {}) },
          }),
        },
        {
          // The real click gate, with no engine or data behind it.
          ...createChatTable({ engine: () => null, kept, isOpen }),
          names: ['chat.deleteChat'],
        },
      ],
      isOpen
    ),
    ...{ leaves: () => false, closes: async () => false, changed() {} },
    mayClose: async () => true,
  });
  void pages.open();
  window.contentView.addChildView(pages.view);
  // The sidebar of the window, which shows Chat's list.
  let frame;
  const { view: bar, update } = createBarView({
    ...{ text: stringsFor(language), locale: language },
    ...{ hasLumen: true, hasPages: true, pins: () => undefined },
    ...{ rows: () => 3, hasSearch: () => true, profile() {}, hover() {} },
    open: (item) => frame.opening(item),
    press: (name) => name === 'back' && frame.back(),
  });
  window.contentView.addChildView(bar);
  bar.setBounds({ x: 0, y: 0, width: SIDE, height: 860 });
  const side = bar.webContents;
  frame = new SideFrame({
    ...{ window, bar: side, lists: pages.side, unfold() {} },
    toPage: () => pages.focus(),
  });
  await new Promise((resolve) => side.once('did-finish-load', resolve));
  const colour = () =>
    update({
      ...{ active: 'chat', signedIn: true, here: false },
      ...{ library: 'Personal', saves: null, leaving: false },
    });
  pages.setShown(true);
  const { webContents: contents } = pages.view;
  contents.on('console-message', ({ message }) =>
    console.log(`page: ${message}`)
  );
  const run = (code) => contents.executeJavaScript(code);
  const size = (width) => {
    window.setContentSize(SIDE + width, 860);
    pages.view.setBounds({ x: SIDE, y: 0, width, height: 860 });
  };
  const has = (selector) =>
    until(
      () => run(`document.querySelector(${JSON.stringify(selector)}) !== null`),
      selector
    );
  const inSide = (code) => side.executeJavaScript(code);
  const rows = () =>
    inSide(
      `[...document.querySelectorAll('.side-list [data-row]')].filter((one) => one.checkVisibility()).length`
    );
  const hasRows = (count) =>
    until(
      async () => (await rows()) === count,
      `${count} chats in the sidebar`
    );
  const press = (selector) =>
    run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const address = () => run('location.hash');
  const atNewChat = async () => {
    await until(async () => (await address()) === '#/chat', 'new chat route');
    await has('.chat-column h1');
    await has('textarea');
  };
  const newChat = async () => {
    // Asking for the active app again keeps the current conversation.
    await inSide(
      `document.querySelector('.side-do [data-action="new"]').click()`
    );
    await atNewChat();
  };
  size(1080);
  await until(() => pages.state === 'open', 'open');
  pages.go('/chat');
  await atNewChat();
  for (const mode of ['light', 'dark']) {
    nativeTheme.themeSource = mode;
    colour();
    const picture = async (name, of = contents) => {
      await sleep(600);
      // Nothing is wider than the window, and no line of an answer is uneven.
      const wide = await of.executeJavaScript(
        'document.documentElement.scrollWidth - innerWidth'
      );
      if (wide > 0) console.log(`WIDE  ${name}: ${wide}`);
      const file = `chat-${language}-${mode}-${name}.png`;
      writeFileSync(join(out, file), (await of.capturePage()).toPNG());
      console.log(`ok    ${file}`);
    };
    await hasRows(chats.length);
    assert.equal(
      await inSide("document.querySelectorAll('.side-nav button svg').length"),
      4
    );
    assert.equal(
      await inSide("document.querySelectorAll('.side .letters').length"),
      0
    );
    if (mode === 'dark') await newChat();
    const geometry = async () => {
      const shell = await run(`(() => {
        const box = (selector) => {
          const node = document.querySelector(selector);
          const { x, y, width, height } = node.getBoundingClientRect();
          return [x, y, width, height, node.clientWidth];
        };
        const viewport = box('[data-lumen-part], main[data-shell=chat] > section');
        const scroller = box('[data-lumen-part], [data-chat-scroll]');
        return [box('[data-app-title]'), box('[data-app-title] > span'),
          box('main[data-shell=chat]'), viewport.slice(0, 4), scroller[4]];
      })()`);
      const nav =
        await inSide(`[...document.querySelectorAll('.side-nav button')].map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y, width, height];
      })`);
      return { shell, nav, sidebar: bar.getBounds() };
    };
    await has('[data-app-title] .chat-model');
    const before = await geometry();
    assert.equal(before.shell[0][3], 52);
    for (const part of ['records', 'graph', 'memory', 'chat']) {
      await inSide(
        `document.querySelector('[data-row="library-${part}"]').click()`
      );
      await has(
        part === 'chat'
          ? '[data-app-title] .chat-model'
          : `[data-lumen-part="${part}"]`
      );
      const group = part === 'chat' ? 'library' : 'nav-' + part;
      await until(() => pages.side.now?.list?.groups[0]?.id === group, part);
      await run(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      );
      const after = await geometry();
      console.log('Lumen', mode, part, JSON.stringify(after));
      assert.deepEqual(after, before);
    }
    await hasRows(chats.length);
    // The list stands in the sidebar, and nowhere else.
    assert.equal(await run(`document.querySelector('.chat-list')`), null);
    const shared =
      language === 'vi' ? 'Ai dùng tài khoản macOS này' : 'Anyone who uses';
    // Once the sidebar was read before the note stood in it. The log says how long that lasts.
    const asked = Date.now();
    let looks = 0;
    let sideText = '';
    while (!sideText.includes(shared) && Date.now() - asked < 5_000) {
      if (looks) await sleep(50);
      sideText = await inSide(`document.querySelector('.side').innerText`);
      looks += 1;
    }
    console.log(`note in the sidebar: look ${looks}, ${Date.now() - asked} ms`);
    assert.ok(sideText.includes(shared), sideText || 'no text in the sidebar');
    assert.ok((await run('document.body.innerText')).includes(shared));
    await picture('empty');
    await picture('side', side);
    assert.equal(
      await inSide(
        `document.querySelector('[data-row="${idOf(7)}"] .words').textContent`
      ),
      markup
    );
    assert.equal(
      await inSide(`document.querySelector('.side-list [data-row] .words b')`),
      null
    );
    pages.go(`/chat/${idOf(1)}`);
    await has('.chat-sources-open');
    await until(
      async () =>
        (await run(`document.querySelectorAll('.lumen-cite').length`)) > 3,
      'the chips'
    );
    await run(`document.querySelector('.chat-turn').scrollIntoView()`);
    await picture('open');
    await until(
      () =>
        inSide(
          `document.querySelector('.side [aria-current=page]')?.dataset.row === '${idOf(1)}'`
        ),
      'the open chat in the sidebar'
    );
    await picture('side-open', side);
    await press('.chat-sources-open');
    await run(
      `document.querySelector('.chat-sources').scrollIntoView({ block: 'end' })`
    );
    await picture('sources');
    size(480);
    await picture('narrow');
    size(1080);
    await run(`document.querySelector('.chat-turn').scrollIntoView()`);
    await press('.chat-asked .chat-icon');
    await has('#chat-edit-hint');
    await picture('editing');
    // A changed question whose answer fails takes nothing away.
    await contents.insertText(' ?');
    await run(
      `document.querySelector('#chat-edit-hint').closest('form').requestSubmit()`
    );
    await has('.chat-failed');
    assert.equal(
      await run(`document.querySelectorAll('.chat-turn').length`),
      turns.length + 1
    );
    await picture('change-failed');
    await press('.chat-model');
    await has('#chat-models-cloud-google');
    await picture('models');
    pages.go(`/chat/${writing.chat}`);
    await has('.chat-answer[data-writing]');
    await picture('writing');
  }
  // The main tests cover the 409 and stream. Exercise both page answers here.
  pages.go(`/chat/${idOf(4)}`);
  await has('.chat-sources-open');
  const example = 'Paper or cloth?';
  const input = "document.querySelector('textarea')";
  const submit = () => run(`${input}.closest('form').requestSubmit()`);
  const contains = (selector) =>
    run(
      `document.querySelector('${selector}')?.textContent.includes(${JSON.stringify(webReason)})`
    );
  contents.focus();
  await run(`${input}.focus()`);
  await contents.insertText(example);
  await until(
    async () => (await run(`${input}.value`)) === example,
    'question'
  );
  refusal = 'immediate';
  await submit();
  await until(() => contains('#chat-note[role=alert]'), 'web refusal');
  assert.equal(await run(`${input}.value`), example);
  const file = `chat-${language}-web-refusal.png`;
  await run(
    'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))'
  );
  writeFileSync(join(out, file), (await contents.capturePage()).toPNG());
  console.log(`ok    ${file}`);
  refusal = 'web_ours';
  await submit();
  await until(() => contains('.chat-failed'), 'web refusal during answer');
  const failed = await run(
    "document.querySelector('.chat-failed')?.closest('.chat-turn')?.textContent"
  );
  assert.ok(failed?.includes(example));
  refusal = '';
  console.log('ok    web search refusal and question', language);
  pages.go(`/chat/${writing.chat}`);
  await has('.chat-answer[data-writing]');
  // A menu event received after the list changed must not act on the new one.
  const previous = pages.side.now.number;
  const menu = { is: 'menu', id: idOf(1), action: 'pin' };
  await inSide(`document.querySelector('.side-list [data-row] .dots').click()`);
  await until(() => hasQuestion(), 'native chat menu');
  setLocked(true);
  await until(() => !hasQuestion(), 'menu closed at lock');
  await hasRows(0);
  assert.equal(pages.side.did(previous, menu), false);
  setLocked(false);
  await hasRows(chats.length);
  assert.equal(pages.side.did(previous, menu), false);
  await inSide(`document.querySelector('.side-list [data-row] .dots').click()`);
  await until(() => hasQuestion(), 'reopen native menu after unlock');
  setLocked(true);
  setLocked(false);
  await until(() => !hasQuestion(), 'menu closed after fast unlock');
  await hasRows(chats.length);
  await newChat();
  const field = () => run(`document.querySelector('textarea')?.value`);
  contents.focus();
  await run(`document.querySelector('textarea').focus()`);
  await contents.insertText('Unsent by Anna');
  await until(async () => (await field()) === 'Unsent by Anna', 'typing');
  await run(`{
    const field = document.querySelector('textarea');
    field.setSelectionRange(3, 7);
    window.afterLook = new Promise((done) => {
      const stop = window.tuturuuu.onChange(() => {
        stop();
        requestAnimationFrame(() => requestAnimationFrame(() => done(true)));
      });
    });
    true;
  }`);
  nativeTheme.themeSource = 'light';
  colour();
  pages.changed();
  await run('window.afterLook');
  assert.equal(await field(), 'Unsent by Anna');
  assert.deepEqual(
    await run(
      `[document.activeElement.selectionStart, document.activeElement.selectionEnd]`
    ),
    [3, 7]
  );
  console.log('ok    draft, focus and selection after a look change');
  assert.equal(await pages.mayClose(), true);
  assert.equal((await kept.read(idOf(90), null)).text, 'Unsent by Anna');
  side.focus();
  await inSide(`document.querySelector('.side input').focus()`);
  await side.insertText(T.titles[0]);
  await hasRows(1);
  assert.equal(pages.side.now.list.search.answers, T.titles[0]);
  const old = pages.side.now.number;
  const rename = { is: 'menu', id: idOf(1), action: 'rename' };
  assert.equal(pages.side.did(old, rename), true);
  const title = '[role="dialog"] input';
  await has(title);
  contents.focus();
  await run(`document.querySelector('${title}').select()`);
  await contents.insertText('Half a title by Anna');
  await until(
    async () =>
      (await run(`document.querySelector('${title}').value`)) ===
      'Half a title by Anna',
    'rename in progress'
  );
  pages.side.signInChanging();
  await hasRows(0);
  person = 'binh';
  kept.follow();
  const { whose } = await kept.read(idOf(90), null);
  await kept.keep(whose, idOf(90), null, 'Binh alone');
  pages.changed('account');
  pages.side.signInSettled();
  await hasRows(chats.length);
  await until(async () => (await field()) === 'Binh alone', 'new account');
  assert.equal(pages.side.did(old, menu), false);
  assert.equal(pages.side.did(old, rename), false);
  assert.equal(await run(`!!document.querySelector('${title}')`), false);
  assert.equal(await inSide(`document.querySelector('.side input').value`), '');
  assert.equal(pages.side.now.list.search.answers, '');
  assert.ok(pages.side.now.list.search.clears > 0);
  assert.ok(searches.some((one) => one.person === 'anna'));
  assert.equal(
    searches.some((one) => one.person === 'binh'),
    false
  );
  assert.equal(await pages.mayClose(), true);
  assert.deepEqual(labels, []);
  console.log('ok    markup, stale menu, lock, search and rename after switch');
  const keys = (keyCode, target = contents) => {
    for (const type of ['keyDown', 'keyUp'])
      target.sendInputEvent({ type, keyCode, modifiers: ['meta'] });
  };
  contents.focus();
  await run(`document.querySelector('textarea').focus()`);
  keys('Z');
  await sleep(250);
  assert.equal(await field(), 'Binh alone');
  side.focus();
  await inSide(`document.querySelector('.side input').focus()`);
  keys('Z', side);
  await sleep(250);
  assert.equal(await inSide(`document.querySelector('.side input').value`), '');
  assert.equal(
    searches.some((one) => one.person === 'binh'),
    false
  );
  contents.focus();
  console.log('ok    undo cannot restore the previous account’s words');

  const remove = () =>
    run(`window.tuturuuu.call('chat.deleteChat', { chat: '${idOf(1)}' })`);
  await sleep(1_100);
  assert.equal((await remove()).ok, false);
  window.focus();
  contents.focus();
  for (const type of ['mouseDown', 'mouseUp'])
    contents.sendInputEvent({
      type,
      x: 20,
      y: 20,
      button: 'left',
      clickCount: 1,
    });
  await sleep(100);
  assert.deepEqual(await remove(), { ok: true, value: { code: 'offline' } });
  assert.equal((await remove()).ok, false);
  console.log('ok    delete needs a click and uses it once');
  pages.go(`/chat/${writing.chat}`);
  await has('.chat-answer[data-writing]');
  // The keys of Chat, as somebody presses them.
  const joined = process.env.CHAT_JOINED_KEYS === '1';
  for (const target of joined ? [contents, side] : [contents]) {
    if (target === side) {
      pages.go(`/chat/${writing.chat}`);
      await has('.chat-answer[data-writing]');
    }
    await hasRows(chats.length);
    const before = await address();
    assert.match(before, /^#\/chat\/./);
    await inSide(`{
      document.querySelector('.side-list [data-row]').focus();
      const field = document.querySelector('.side input');
      field.value = 'probe';
      window.selections = 0;
      field.onselect = () => { window.selections += 1; };
      window.presses = 0;
      document.querySelector('.side-do .side-act').onclick = () => {
        window.presses += 1;
      };
      true;
    }`);
    target.focus();
    keys('F', target);
    await until(
      () =>
        inSide(`document.hasFocus() && document.activeElement.matches('.side input')
          && document.activeElement.selectionStart === 0
          && document.activeElement.selectionEnd === 5 && window.selections > 0`),
      'one search selection'
    );
    await sleep(100);
    assert.equal(await inSide('window.selections'), 1);
    assert.equal(await address(), before);
    await inSide(`document.querySelector('.side input').value = ''`);
    const length = await run('history.length');
    target.focus();
    keys('N', target);
    await atNewChat();
    await sleep(100);
    assert.equal(await run('history.length'), length + 1);
    assert.equal(await inSide('window.presses'), target === side ? 1 : 0);
    const origin = target === side ? 'sidebar' : 'page';
    console.log('ok    one search and new chat from', origin);
  }
  // Somebody searches in the sidebar and opens what was found.
  contents.focus();
  keys('F');
  await until(
    () =>
      inSide(
        `document.hasFocus() && document.activeElement.matches('.side input')`
      ),
    'search focused again after New Chat'
  );
  await side.insertText(T.titles[5]);
  await hasRows(1);
  await inSide(`document.querySelector('.side-list [data-row]').click()`);
  await until(
    async () => (await address()) === `#/chat/${idOf(6)}`,
    'the chat that was found'
  );
  console.log('ok    a chat found and opened in the sidebar');
  // Elsewhere they do nothing.
  pages.go('/tools');
  await until(async () => (await address()).includes('/tools'), 'Tools');
  await sleep(600);
  const elsewhere = await address();
  keys('N');
  await sleep(600);
  assert.equal(await address(), elsewhere);
  console.log('ok    no new chat from another app');
  window.destroy();
}

if (language) {
  const root = mkdtempSync(join(tmpdir(), 'chat-pictures-'));
  app.setPath('userData', join(root, 'app'));
  app.commandLine.appendSwitch('lang', language);
  app.enableSandbox();
  registerOwnScheme();
  app.on('window-all-closed', () => {});
  const end = (code) => {
    rmSync(root, { recursive: true, force: true });
    app.exit(code);
  };
  setTimeout(() => {
    console.log('RED   too slow');
    end(1);
  }, 90_000);
  app
    .whenReady()
    .then(pictures)
    .then(() => end(0))
    .catch((error) => {
      console.log(`RED   ${error.stack}`);
      end(1);
    });
} else {
  // The language of a page is fixed when the app starts, so each has its own.
  const folder = process.argv.at(-1);
  mkdirSync(folder, { recursive: true });
  const done = ['en', 'vi'].map((one) => {
    const env = { ...process.env, PICTURES: folder, PICTURE_LANGUAGE: one };
    const { status } = spawnSync(process.execPath, [import.meta.filename], {
      ...{ env, stdio: 'inherit' },
    });
    return status === 0;
  });
  console.log(done.every(Boolean) ? 'RESULT GREEN' : 'RESULT RED');
  app.exit(done.every(Boolean) ? 0 : 1);
}
