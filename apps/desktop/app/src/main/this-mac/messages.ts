import { clock, type Language, longDate } from '../../page/dates.ts';
import type { Icon } from '../../page/icons.ts';
import type { Counts } from './import.ts';
import type { MessageText } from './message-text.ts';
import type { Earlier } from './place.ts';
import type { OtherPlace } from './places.ts';
import { MOST } from './store.ts';

export const escaped = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** A text of the app: "*" marks what stands out. */
const marked = (text: string): string =>
  escaped(text)
    .split('*')
    .map((part, at) => (at % 2 === 1 ? `<strong>${part}</strong>` : part))
    .join('');

type Button = [action: string, text: string, kind?: 'main'];
export const button = ([action, text, kind = undefined]: Button, label = '') =>
  `<button type="button" class="button${kind ? ` ${kind}` : ''}" data-do="${escaped(action)}"${label ? ` aria-label="${escaped(label)}"` : ''}>${escaped(text)}</button>`;

/** What the message pages need to know about this Mac. */
export type Said = { t: MessageText; language: Language; now: Date };

const dateTime = (at: number, { language, now }: Said) =>
  `${longDate(new Date(at), language, now)}, ${clock(new Date(at))}`;

export function message(
  icon: Icon,
  title: string,
  texts: string[],
  middle: string,
  buttons: Button[],
  plain = false
): string {
  return `<div class="app"><header class="top"><h1>${escaped(title)}</h1></header><main class="stop"><article><span class="mark${plain ? ' plain' : ''}"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${icon}"></use></svg></span>${texts.map((text) => `<p>${marked(text)}</p>`).join('')}${middle}<div class="buttons">${buttons.map((one) => button(one)).join('')}</div></article></main></div>`;
}

/** Before a sign-in: what the app is good for, and that nothing here moves. */
export const signInPage = (
  t: MessageText,
  app: string,
  about: string | undefined
): string =>
  message(
    'lock',
    t.signInTitle(app || t.signInOther),
    [...(about ? [about] : []), t.signInStays],
    '',
    [['sign-in', t.signIn, 'main']],
    true
  );

type Line = { above: string; strong: string; below?: string; end: string };
const lines = (title: string, rows: Line[], first = '') =>
  rows.length === 0 && !first
    ? ''
    : `<section class="planners">${title ? `<h2>${escaped(title)}</h2>` : ''}<ul>${first}${rows
        .map(
          ({ above, strong, below = '', end }) =>
            `<li><div><span>${escaped(above)}</span><strong>${escaped(strong)}</strong>${below ? `<small>${escaped(below)}</small>` : ''}</div>${end}</li>`
        )
        .join('')}</ul></section>`;

/** Every other planner on this Mac, the one changed last first. */
export function planners(
  others: OtherPlace[],
  said: Said,
  title: string,
  open?: OtherPlace
): string {
  const { t } = said;
  const rows = others.map(({ changed }, at) => {
    const strong = dateTime(changed, said);
    const end = button([`open:${at}`, t.open], `${t.openLabel} ${strong}`);
    return { above: t.lastChanged, strong, end };
  });
  const first = open
    ? `<li aria-current="true"><div><span>${escaped(t.lastChanged)}</span><strong>${escaped(dateTime(open.changed, said))}</strong></div><span class="open-now">${escaped(t.openNow)}</span></li>`
    : '';
  return lines(title, rows, first);
}

function compatibility(copy: Earlier, language: Language, newest = false) {
  if (language === 'vi') {
    if (copy.format !== 1) return '1.0 không mở được';
    return newest ? 'Bản mới nhất mở được bằng 1.0' : '1.0 mở được';
  }
  if (copy.format !== 1) return 'Requires a newer version than 1.0';
  return newest ? 'Newest copy for 1.0' : 'Opens in 1.0';
}

/** The copies to go back to, the newest first. */
export function copies(earlier: Earlier[], said: Said): string {
  const { t } = said;
  const newest = earlier.find((copy) => copy.format === 1);
  return lines(
    '',
    earlier.map((copy, at) => {
      const { changed, entries } = copy;
      const label = compatibility(copy, said.language, copy === newest);
      const strong = changed === null ? t.noEntries : dateTime(changed, said);
      return {
        above: t.lastChanged,
        strong,
        below: [t.entries(entries), label].join(' · '),
        end: button(
          [`copy:${at}`, t.use],
          `${t.useLabel} ${strong} · ${label}`
        ),
      };
    })
  );
}

export const facts = (rows: [name: string, value: string][]): string =>
  `<dl>${rows.map(([name, value]) => `<div><dt>${escaped(name)}</dt><dd>${escaped(value)}</dd></div>`).join('')}</dl>`;

export const copyFacts = (copy: Earlier, said: Said): string =>
  facts([
    [
      said.t.copyFrom,
      copy.changed === null ? said.t.noEntries : dateTime(copy.changed, said),
    ],
    [
      said.t.holds,
      [said.t.entries(copy.entries), compatibility(copy, said.language)].join(
        ' · '
      ),
    ],
  ]);

/** What an import would do, before anything is written. */
export function importCheck(
  file: {
    name: string;
    made: number | null;
    leftOut: number;
    links: readonly object[];
  },
  counts: Counts,
  said: Said,
  fresh: boolean
): string {
  const { t } = said;
  const row = (name: string, text: string, number: number, id = '') =>
    number === 0 && name !== t.importNew
      ? ''
      : `<li><div>${id ? `<label for="${id}">${escaped(name)}</label>` : `<strong>${escaped(name)}</strong>`}<small${id ? ` id="${id}-text"` : ''}>${id ? `<span class="when-on">${escaped(text)}</span><span class="when-off">${escaped(t.importOff)}</span>` : escaped(text)}</small></div><b>${number}</b>${id ? `<input class="switch" type="checkbox" role="switch" id="${id}" aria-describedby="${id}-text" checked>` : ''}</li>`;
  // Escaped by hand, because the name of a file may hold a "*".
  const about = `<p><strong>${escaped(file.name)}</strong>${file.made === null ? '. ' : escaped(t.importMade(dateTime(file.made, said)))}${escaped(t.importNothingLost)}</p>${file.leftOut > 0 ? `<p>${escaped(t.importLeftOut(file.leftOut))}</p>` : ''}`;
  const { added, copied, broughtBack, here, inTrash, moved, trash } = counts;
  const { linked = 0, loose = 0 } = counts;
  const nothing = added + copied + broughtBack + linked === 0;
  const below = [
    loose > 0 && t.importLoose(loose),
    linked > 0 && t.importNoOlder,
  ]
    .filter((text) => typeof text === 'string')
    .map((text) => `<p>${escaped(text)}</p>`)
    .join('');
  const table = `<ul class="counts" aria-label="${escaped(t.importCounts)}">${[
    row(t.importNew, trash > 0 ? t.importTrash(trash) : '', added),
    row(t.importCopies, t.importCopiesText, copied, 'copies'),
    row(t.importBack, t.importBackText, broughtBack, 'back'),
    row(t.importHere, t.importSkipped, here + inTrash),
    row(t.importMoved, t.importSkipped, moved),
    row(t.importSubtasks, t.importSubtasksText, linked),
  ].join('')}</ul>`;
  return message(
    'book',
    nothing ? t.importNothing : t.importTitle,
    [],
    about + table + below,
    nothing
      ? [['cancel', t.close, 'main']]
      : [
          ['import', fresh ? t.importNewPlanner : t.import, 'main'],
          ['cancel', t.cancel],
        ]
  );
}

export function importFull(
  here: number,
  counts: Counts | null,
  { t }: Said
): string {
  return message(
    'book',
    t.fullTitle,
    [t.fullText],
    counts
      ? facts([
          [t.fullHere, t.entries(here)],
          [t.fullAdd, t.entries(counts.added + counts.copied)],
          [t.fullRoom, t.entries(MOST.entries)],
        ])
      : '',
    [
      ['import-new', t.importNewPlanner, 'main'],
      ['cancel', t.cancel],
    ]
  );
}
