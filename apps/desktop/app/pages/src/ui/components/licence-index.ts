/** Each range belongs to the original asset. Aliases share one range. */
export type NoticeGroup = {
  source: 'app' | 'engine' | 'references';
  headers: string[];
  text: string;
  raw: string;
};

// The engine heading has its own byte range, but no selectable notice.
type NoticeRange = NoticeGroup | { source: 'heading'; raw: string };

export type LicenceRow = {
  id: number;
  name: string;
  version: string;
  licence: string;
  group: NoticeGroup;
  search: string;
};

const ENGINE =
  'Lumen’s engine, which answers in the app. What follows is its own list.';

/** Only the final balanced parentheses name the licence. Earlier ones can
 * describe a file or the parts covered by a separate notice. */
function label(header: string) {
  if (!header.endsWith(')')) return null;
  let depth = 0;
  for (let at = header.length - 1; at > 0; at--) {
    if (header[at] === ')') depth++;
    if (header[at] !== '(') continue;
    depth--;
    if (depth !== 0) continue;
    if (header[at - 1] !== ' ') return null;
    const title = header.slice(0, at - 1);
    const licence = header.slice(at + 1, -1);
    if (!title || !licence) return null;
    const match = /^(\S+) (\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)(?= |,|$)/u.exec(
      title
    );
    if (!match) return { name: title, version: '', licence };
    return {
      name: match[1]! + title.slice(match[0].length),
      version: match[2]!,
      licence,
    };
  }
  return null;
}

/** release/notices.ts writes 78 equals signs on either side of the names.
 * A rule in a licence on its own is ordinary text. Never split on it alone. */
export function noticeGroups(raw: string): NoticeRange[] {
  const rules = [...raw.matchAll(/^={78}\r?\n/gm)];
  const groups: NoticeRange[] = [];
  let source: 'app' | 'engine' = 'app';
  let start = 0;
  let body = 0;
  let headers: string[] = [];
  const finish = (end: number) => {
    if (end <= start) return;
    const range = raw.slice(start, end);
    if (headers[0] === ENGINE) {
      groups.push({ source: 'heading', raw: range });
      return;
    }
    groups.push({
      source: headers.length ? source : 'references',
      headers,
      text: raw.slice(body, end),
      raw: range,
    });
  };
  for (let i = 0; i + 1 < rules.length; i++) {
    const open = rules[i]!;
    const close = rules[i + 1]!;
    const after = close.index + close[0].length;
    const blank = raw.startsWith('\r\n', after) ? 2 : 1;
    if (raw[after + blank - 1] !== '\n') continue;
    const before = raw.slice(Math.max(0, open.index - 3), open.index);
    if (open.index && !/\n\r?\n$/u.test(before)) continue;
    const names = raw.slice(open.index + open[0].length, close.index);
    const lines = names.replace(/\r?\n$/u, '').split(/\r?\n/u);
    const engine = lines.length === 1 && lines[0] === ENGINE;
    if (!engine && !lines.every((line) => label(line))) continue;
    finish(open.index);
    if (engine) source = 'engine';
    headers = lines;
    start = open.index;
    body = after + blank;
    i++;
  }
  // Unknown formats stay available as a single verbatim document.
  if (!headers.length) return [];
  finish(raw.length);
  return groups;
}

export function licenceRows(groups: NoticeRange[]): LicenceRow[] {
  const rows: LicenceRow[] = [];
  for (const group of groups) {
    if (group.source === 'heading' || !group.text.trim()) continue;
    const references = group.source === 'references';
    // The program inventory repeats some package names. Keep those hits
    // on their notices, while keeping the inventory itself in this document.
    const headers = references
      ? [group.text.split('Programs in this app:')[0]!]
      : group.headers;
    for (const header of headers) {
      const fields = references
        ? {
            name: ['Electron', 'Chromium']
              .filter((name) => header.includes(name))
              .join(' / '),
            version: '',
            licence: '',
          }
        : label(header);
      if (!fields) continue;
      const context = group.source === 'engine' ? 'Lumen ' : '';
      // Some Bun credits are named only in the body of this grouped entry.
      const names = fields.name === 'Other work in Bun' ? group.text : '';
      rows.push({
        ...fields,
        id: rows.length,
        group,
        search: (context + header + ' ' + names).toLowerCase(),
      });
    }
  }
  const order = { app: 0, engine: 1, references: 2 };
  const byName = new Intl.Collator('en', {
    numeric: true,
    sensitivity: 'base',
  });
  return rows.sort(
    (a, b) =>
      order[a.group.source] - order[b.group.source] ||
      byName.compare(a.name, b.name) ||
      byName.compare(a.version, b.version)
  );
}

export function matchingRows(rows: LicenceRow[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/u);
  return rows.filter(({ search }) =>
    terms.every((term) => search.includes(term))
  );
}
