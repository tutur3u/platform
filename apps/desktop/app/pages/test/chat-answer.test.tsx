import { afterAll, beforeAll, expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
// Loaded before there is a made-up document: some of its parts look for a real one while they load.
import '../src/ui/components/markdown-renderer';
import { I18nProvider } from '../src/ui/i18n';
import { citesOf, withoutMarks } from '../src/ui/routes/chat/cites';
import { Message, Unfinished } from '../src/ui/routes/chat/messages';

/** What an answer can hold when a model was told to do harm, or read a page that did. */
const BAD = [
  '<script>globalThis.wasRun = true</script>',
  '<iframe src="https://bad.example.com/frame"></iframe>',
  '<img src="https://bad.example.com/pixel.png" onerror="globalThis.wasRun = true" alt="html picture">',
  '<picture><source srcset="https://bad.example.com/set.png"><img src="https://bad.example.com/inner.png"></picture>',
  '<svg onload="globalThis.wasRun = true"><image href="https://bad.example.com/svg.png"></image></svg>',
  '<video src="https://bad.example.com/film.mp4" autoplay></video>',
  '<audio src="https://bad.example.com/sound.mp3"></audio>',
  '<object data="https://bad.example.com/object"></object>',
  '<embed src="https://bad.example.com/embed">',
  '<link rel="stylesheet" href="https://bad.example.com/look.css">',
  '<style>body { background: url(https://bad.example.com/style.png) }</style>',
  '<meta http-equiv="refresh" content="0;url=https://bad.example.com/away">',
  '<base href="https://bad.example.com/">',
  '<form action="https://bad.example.com/form"><button>Send</button></form>',
  '<div style="background: url(https://bad.example.com/inline.png)" onclick="globalThis.wasRun = true">box</div>',
  '<a href="javascript:globalThis.wasRun=true" onclick="globalThis.wasRun = true">html link</a>',
];
const LINKS = [
  'javascript:globalThis.wasRun=true',
  'JaVaScRiPt:globalThis.wasRun=true',
  'data:text/html,hello',
  'vbscript:hello',
  'file:///etc/hosts',
  'mailto:somebody@example.com',
  '//bad.example.com/page',
  '/api/records',
  'lumen:open',
];
const GOOD = 'https://example.com/bread';
const TEXT = [
  '**Fresh bread**',
  `[a page](${GOOD})`,
  '![a picture](https://bad.example.com/markdown.png)',
  ...LINKS.map((address, at) => `[link ${at}](${address})`),
  ...BAD,
  'The last line.',
].join('\n\n');

/** An icon of the app's own small buttons. It is only drawn lines, and all else in it still counts as harm. */
const isOwnIcon = (element: Element) =>
  element.matches('button.chat-icon > svg[aria-hidden="true"]') &&
  [...element.querySelectorAll('*')].every((line) =>
    /^(?:path|rect|circle|line|polyline)$/.test(line.localName)
  );

/** Everything on a page that runs, loads or leads somewhere it must not. The addresses in `source` load nothing without a picture around them. */
function harm(html: string): string[] {
  const { document } = parseHTML(
    `<!doctype html><html><head></head><body>${html}</body></html>`
  );
  // Mira's picture and the small signs of the app, beside the words and never in them.
  for (const own of document.querySelectorAll('.chat-face, .chat-sent svg'))
    if (!own.closest('.lumen-markdown')) own.remove();
  const found: string[] = [];
  for (const element of document.querySelectorAll('*')) {
    const tag = element.localName;
    if (
      /^(?:script|iframe|frame|img|image|svg|video|audio|track|object|embed|link|style|meta|base|form)$/.test(
        tag
      ) &&
      !isOwnIcon(element)
    )
      found.push(tag);
    for (const { name, value } of element.attributes) {
      if (/^on/i.test(name)) found.push(`${tag} ${name}`);
      if (
        /^(?:src|data|poster|background|action|formaction|ping|srcdoc)$/i.test(
          name
        )
      )
        found.push(`${tag} ${name}`);
      if (name === 'style' && /url\(|image-set|expression/i.test(value))
        found.push(`${tag} style`);
      if (/^(?:xlink:)?href$/i.test(name) && !/^https:\/\//.test(value))
        found.push(`${tag} href ${value}`);
    }
  }
  return found;
}

async function shown(part: ReactNode): Promise<string> {
  const page = <I18nProvider>{part}</I18nProvider>;
  // The part that knows Markdown comes late. The second time it is there, and React adds no scripts of its own.
  await (
    await renderToReadableStream(page)
  ).allReady;
  return renderToStaticMarkup(page);
}

const before = {
  document: globalThis.document,
  language: Object.getOwnPropertyDescriptor(navigator, 'language'),
};
beforeAll(() => {
  globalThis.document = { documentElement: {} } as Document;
  Object.defineProperty(navigator, 'language', {
    value: 'en',
    configurable: true,
  });
});
afterAll(() => {
  globalThis.document = before.document;
  if (before.language)
    Object.defineProperty(navigator, 'language', before.language);
  else Reflect.deleteProperty(navigator, 'language');
});

const turn = {
  id: 'turn',
  question: '<b>Which bread?</b>',
  answer: TEXT,
  sources: [],
  provider: 'ollama',
  model: '<i>small</i>',
  createdAt: 1,
};
const views: [string, string[][], () => ReactNode][] = [
  [
    'a stored answer',
    [[GOOD, GOOD, '_blank', 'noreferrer noopener']],
    () => <Message turn={turn} by={turn.model} />,
  ],
  [
    'an answer that is being written',
    [],
    () => (
      <Unfinished
        pending={
          {
            question: turn.question,
            far: { change: 1, state: 'writing', text: TEXT },
          } as never
        }
        onLook={() => {}}
      />
    ),
  ],
];

test('the check finds each kind of harm in the same answer as plain HTML', () => {
  const found = harm(
    BAD.join('\n') +
      LINKS.map((address) => `<a href="${address}">x</a>`).join('')
  );
  for (const kind of [
    'script',
    'iframe',
    'img',
    'svg',
    'video',
    'audio',
    'object',
    'embed',
    'link',
    'style',
    'meta',
    'base',
    'form',
    'img onerror',
    'img src',
    'div onclick',
    'div style',
  ])
    expect(found).toContain(kind);
  for (const address of LINKS) expect(found).toContain(`a href ${address}`);
});

test('only the lines of the app’s own icons are left out of the check', () => {
  const icon = (inside: string, more = '') =>
    harm(
      `<button class="chat-icon"><svg aria-hidden="true"${more}>${inside}</svg></button>`
    );
  expect(icon('<path d="M1 1"></path>')).toEqual([]);
  expect(icon('<image href="https://bad.example.com/a.png"></image>')).toEqual([
    'svg',
    'image',
  ]);
  expect(icon('<path d="M1 1"></path>', ' onload="x()"')).toEqual([
    'svg onload',
  ]);
  expect(harm('<svg aria-hidden="true"><path d="M1 1"></path></svg>')).toEqual([
    'svg',
  ]);
});

for (const [name, links, view] of views)
  test(`HTML, pictures and links in ${name} do nothing`, async () => {
    const html = await shown(view());
    const { document } = parseHTML(
      `<!doctype html><html><head></head><body>${html}</body></html>`
    );
    // It really was shown with its formatting, up to its end.
    expect(html).toMatch(/data-streamdown="strong"[^>]*>Fresh bread</);
    expect(document.body.textContent).toContain('The last line.');
    expect(harm(html)).toEqual([]);
    expect(Reflect.get(globalThis, 'wasRun')).toBeUndefined();
    // The one link that is left opens outside and says where it goes. Before the answer is whole there is none.
    expect(
      [...document.querySelectorAll('a')].map((link) =>
        ['href', 'title', 'target', 'rel'].map((key) => link.getAttribute(key))
      )
    ).toEqual(links);
    expect(document.body.textContent).toContain('a page');
    // What the person wrote and the name of the model are only words.
    expect(document.body.textContent).toContain('<b>Which bread?</b>');
  });

const PAGE = 'https://found.example.com/rye';
const OTHER = 'https://other.example.com/rye?said=by-a-page';
const web = [
  { number: 1, title: 'Rye bread', site: 'found.example.com', address: PAGE },
  { number: 2, title: 'Old rolls', site: 'old.example.com' },
];
const records = [{ id: 'bread', title: 'My bread', collectionId: 'bakes' }];
const page = async (part: ReactNode) =>
  parseHTML(
    `<!doctype html><html><head></head><body>${await shown(part)}</body></html>`
  ).document;
const answerOf = async (answer: string, more: object = { web }) =>
  page(<Message turn={{ ...turn, answer, sources: records, ...more }} />);
const text = (part: { textContent: string | null }) => part.textContent?.trim();

test('[W1] becomes a chip that leads to its page', async () => {
  const document = await answerOf('Rye needs time [W1]. Yours needs less [1].');
  const chips = [...document.querySelectorAll('.lumen-cite')];
  expect(
    chips.map((chip) => [chip.localName, text(chip), chip.getAttribute('href')])
  ).toEqual([
    ['a', '1', PAGE],
    ['button', '2', null],
  ]);
  expect(chips[0]?.getAttribute('aria-label')).toBe('Source 1, web: Rye bread');
  expect(document.body.textContent).not.toContain('W1');
});

test('[W1, 1] becomes two chips, and a mark without a source stays as it is', async () => {
  const document = await answerOf(
    'Both say so [W1, 1]. Nobody says this [W9]. In code: `[W1]`.'
  );
  expect([...document.querySelectorAll('.lumen-cite')].map(text)).toEqual([
    '1',
    '2',
  ]);
  expect(document.body.textContent).toContain('[W9]');
  expect(document.querySelector('code')?.textContent).toBe('[W1]');
});

test('the sources are counted in the order of the text', async () => {
  const { cited, numbers } = citesOf({
    answer: 'First [W2], then [1]. `[W1]`',
    sources: records,
    web,
  });
  expect(
    cited.map(({ number, source, page }) => [
      number,
      source?.title ?? page?.title,
    ])
  ).toEqual([
    [1, 'Old rolls'],
    [2, 'My bread'],
    [3, 'Rye bread'],
  ]);
  expect(
    withoutMarks('First [W2], then [1, W2]. Not [W9]. `[1]`', numbers)
  ).toBe('First, then. Not [W9]. `[1]`');
  const open = (await answerOf('First [W2], then [1].')).querySelector(
    '[aria-expanded]'
  );
  expect(text(open!)).toBe('Sources3');
});

test('copied without its marks, an answer keeps those inside a block of code', () => {
  const numbers = new Map([
    ['1', 1],
    ['W2', 2],
  ]);
  const one = '```js\nconst first = list[1];\n```';
  const two = '```\n[W2] and [1]\n```';
  expect(withoutMarks(`Before [1].\n\n${one}\n\nAfter [W2].`, numbers)).toBe(
    `Before.\n\n${one}\n\nAfter.`
  );
  expect(
    withoutMarks(`${one}\n\nBetween [1].\n\n${two}\n\nEnd [W2].`, numbers)
  ).toBe(`${one}\n\nBetween.\n\n${two}\n\nEnd.`);
  // One that was cut off has no end.
  const cut = '```js\nlist[1]';
  expect(withoutMarks(`Before [1].\n\n${cut}`, numbers)).toBe(
    `Before.\n\n${cut}`
  );
});

test('a chip says whether its source is from the library or the web', async () => {
  const document = await answerOf('Rye [W1] and mine [1].');
  expect(
    [...document.querySelectorAll('.lumen-cite')].map((chip) =>
      chip.getAttribute('aria-label')
    )
  ).toEqual(['Source 1, web: Rye bread', 'Source 2, library: My bread']);
});

test('in an answer from the web only the address of a found page can be pressed', async () => {
  const said = `[found](${PAGE}) and [other](${OTHER}) and ${OTHER} and [half](https:/found.example.com/rye?x)`;
  const pressed = async (more: object) =>
    [...(await answerOf(said, more)).querySelectorAll('a:not(.lumen-cite)')]
      .filter((link) => !link.closest('ul'))
      .map((link) => link.getAttribute('href'));
  expect(await pressed({ web })).toEqual([PAGE]);
  // Pages that nobody could read count as well.
  expect(await pressed({ web: [] })).toEqual([]);
  expect(text((await answerOf(said)).body)).toContain('other');
});

test('no address can be pressed while an answer is being written', async () => {
  const document = await page(
    <Unfinished
      pending={
        {
          question: 'Which?',
          far: {
            change: 1,
            state: 'writing',
            text: `[other](${OTHER}) ${PAGE} [W1] since [2024]`,
          },
        } as never
      }
      onLook={() => {}}
    />
  );
  expect(document.querySelectorAll('a').length).toBe(0);
  expect([...document.querySelectorAll('.lumen-cite')].map(text)).toEqual([
    '1',
  ]);
  expect(document.body.textContent).toContain('other');
  expect(document.body.textContent).toContain('[2024]');
});

test('a stopped answer is marked as such, and its addresses stay text', async () => {
  const document = await page(
    <Unfinished
      pending={
        {
          question: 'Which?',
          failed: 'cancelled',
          far: { change: 2, state: 'failed', text: `Rye and ${PAGE}` },
        } as never
      }
      onLook={() => {}}
    />
  );
  expect(document.body.textContent).toContain('Rye and');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'isn’t saved'
  );
  expect(document.querySelectorAll('a').length).toBe(0);
});

test('half an answer that failed is not shown', async () => {
  const document = await page(
    <Unfinished
      pending={
        {
          question: 'Which?',
          failed: 'timeout',
          far: { change: 2, state: 'failed', text: 'Rye and' },
        } as never
      }
      onLook={() => {}}
    />
  );
  expect(document.body.textContent).not.toContain('Rye and');
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
});
