import type { Fact, Finding, Input, Item, Source } from './types';

/** Bounds that keep a review linear in the input and its output small. */
export const LIMITS = {
  /** Records read; later ones (by id order) are ignored. */
  records: 3000,
  /** Findings returned per kind. */
  perKind: 240,
  /** Characters of field text read per record. */
  bodyChars: 6000,
  /** Leading tokens of a record that feed shared-phrase indexing. */
  termTokens: 300,
  /** A phrase held by more records than this is too common to connect them. */
  termDocs: 6,
  /** An identity held by more records than this is a shared mailbox, not a person. */
  identityDocs: 5,
  /** Candidate pairs tracked while indexing. */
  pairBudget: 300_000,
  /** Candidate pairs examined in full. */
  examined: 2400,
} as const;

const MENTION_TARGET_MAX = 30;
const MENTIONS_PER_RECORD = 20;
const HUB_DEGREE = 40;
const DUPLICATE_GROUP_MAX = 50;
const LINKS_MAX = 50_000;

const words = (text: string) => new Set(text.split(' '));

const STOP = words(
  'a an and are as at be but by for from has have he her his i if in is it its of on or our she so that the their them then there these they this to was we were what when which who will with you your not no can do does did just than too very also into out up about over after before more most other some such only own same both each any all been being how why where while would should could may might must shall us me my him am ' +
    'va la cua cho voi trong mot nhung cac cung den tu o khi thi ma da se dang duoc bi nay do day kia nhu neu nen vi sao nao gi ai khong co con ra vao len xuong lai moi het rat qua de ve theo tren duoi sau truoc ngoai giua boi hay hoac tuy nhieu it nua van chi ta toi minh anh em ong ba ho no chung'
);
const GENERIC = words(
  'note notes untitled new page doc docs document documents draft copy misc todo todos list lists item items meeting meetings task tasks idea ideas test temp template stuff thing things general summary ghi chu cuoc hop danh sach tai lieu nhap mau'
);
const DATE = words(
  'january february march april june july august september sept october november december jan feb mar apr jun jul aug sep oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun today yesterday tomorrow week month year day thang nam ngay tuan quy'
);
const ORDINAL = /^\d+(st|nd|rd|th)$/;
const ROLE_MAILBOX = words('noreply no-reply donotreply info support admin hello contact sales team office mail mailer postmaster');

/** Lower-cases, strips accents (Vietnamese included) and splits into letter and digit runs. */
export function fold(text: string): string[] {
  const plain = text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
  return plain.match(/[\p{L}\p{N}]+/gu) ?? [];
}

function content(token: string): boolean {
  return (
    token.length >= 2 &&
    /\p{L}/u.test(token) &&
    !STOP.has(token) &&
    !GENERIC.has(token) &&
    !DATE.has(token) &&
    !ORDINAL.test(token)
  );
}

type Rec = {
  i: number;
  item: Item;
  titleTokens: string[];
  titleKey: string;
  titleContent: number;
  body: string[];
  bodyKey: string;
  size: number;
  identities: string[];
  rare: Map<string, number>;
};

function identities(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.toLowerCase().matchAll(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g)) {
    const [local = '', domain = ''] = match[0].replace(/\.+$/, '').split('@');
    const base = local.split('+')[0] ?? '';
    if (base && !ROLE_MAILBOX.has(base) && !domain.startsWith('example.')) found.add(`e:${base}@${domain}`);
  }
  for (const match of text.toLowerCase().matchAll(/https?:\/\/[^\s<>"'`)\]]+/g)) {
    try {
      const url = new URL(match[0]);
      const path = url.pathname.replace(/\/+$/, '');
      if (path.length >= 4) found.add(`u:${url.hostname.replace(/^www\./, '')}${path}`);
    } catch {
      // not a URL
    }
  }
  return [...found].sort().slice(0, 20);
}

function prepare(source: Source, i: number): Rec {
  const titleTokens = fold(source.title);
  let left: number = LIMITS.bodyChars;
  const body: string[] = [];
  let text = '';
  const fields = source.fields ?? {};
  for (const key of Object.keys(fields).sort()) {
    const value = fields[key];
    if (typeof value !== 'string' || !value.trim() || left <= 0) continue;
    const part = value.slice(0, left);
    left -= part.length;
    text += `${part}\n`;
    body.push(...fold(part), '');
  }
  const bodyContent = body.filter(content);
  return {
    i,
    item: {
      id: source.id,
      title: source.title,
      collectionId: source.collectionId,
      revision: source.revision,
      synthetic: source.synthetic,
    },
    titleTokens,
    titleKey: titleTokens.join(' '),
    titleContent: titleTokens.filter(content).length,
    body,
    bodyKey: bodyContent.join(' '),
    size: bodyContent.length,
    identities: identities(text),
    rare: new Map(),
  };
}

function termsOf(rec: Rec): Set<string> {
  const sequence = [...rec.titleTokens, '', ...rec.body.slice(0, LIMITS.termTokens)];
  const terms = new Set<string>();
  let previous = '';
  for (const token of sequence) {
    const ok = content(token);
    if (ok && token.length >= 6) terms.add(token);
    if (ok && previous) terms.add(`${previous} ${token}`);
    previous = ok ? token : '';
  }
  return terms;
}

type Support = {
  /** 1: left names right's title, 2: right names left's, 3: both. */
  mention: number;
  email: boolean;
  url: boolean;
  phrases: number;
  topics: number;
  score: number;
  common: number;
};

/** Index key for the two tokens starting at `at`, so common first words stay cheap. */
const prefix = (tokens: string[], at: number) => `${tokens[at] ?? ''}\u0000${tokens[at + 1] ?? ''}`;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type Scored = { finding: Finding; score: number };

function select(items: Scored[]): Finding[] {
  const order = (a: Scored, b: Scored) =>
    b.score - a.score ||
    compare(a.finding.left.id, b.finding.left.id) ||
    compare(a.finding.right?.id ?? '', b.finding.right?.id ?? '');
  const sorted = [...items].sort(order);
  const used = new Map<string, number>();
  const chosen = new Set<Scored>();
  for (const cap of [2, 6]) {
    for (const item of sorted) {
      if (chosen.size >= LIMITS.perKind) break;
      if (chosen.has(item)) continue;
      const ids = [item.finding.left.id, ...(item.finding.right ? [item.finding.right.id] : [])];
      if (ids.some((id) => (used.get(id) ?? 0) >= cap)) continue;
      for (const id of ids) used.set(id, (used.get(id) ?? 0) + 1);
      chosen.add(item);
    }
  }
  return sorted.filter((item) => chosen.has(item)).map((item) => item.finding);
}

/**
 * Reviews records across collections and returns typed, explainable findings.
 *
 * Deterministic for any ordering of the input, linear in its size apart from
 * bounded pair work, and never returns raw field text: evidence values are short
 * fixed tokens, and items carry only their identity fields. Real and synthetic
 * records are never compared.
 */
export function detect(input: Input): Finding[] {
  const sorted = [...input.records].sort(
    (a, b) =>
      compare(a.id, b.id) ||
      compare(a.collectionId, b.collectionId) ||
      compare(a.title, b.title) ||
      a.revision - b.revision
  );
  const recs: Rec[] = [];
  const indexOf = new Map<string, number>();
  for (const source of sorted) {
    if (recs.length >= LIMITS.records) break;
    if (indexOf.has(source.id)) continue;
    indexOf.set(source.id, recs.length);
    recs.push(prepare(source, recs.length));
  }
  const n = recs.length;
  if (n === 0) return [];
  const pair = (i: number, j: number) => (i < j ? i * n + j : j * n + i);

  // Existing and removed relations, in either direction.
  const connected = new Set<number>();
  const removed = new Set<number>();
  const directed = new Set<string>();
  const linkedIds = new Set<string>();
  const adjacency: Set<number>[] = recs.map(() => new Set());
  for (const link of input.links.slice(0, LINKS_MAX)) {
    linkedIds.add(link.source);
    linkedIds.add(link.target);
    directed.add(`${link.source}\u0000${link.target}`);
    const a = indexOf.get(link.source);
    const b = indexOf.get(link.target);
    if (a === undefined || b === undefined || a === b) continue;
    connected.add(pair(a, b));
    adjacency[a]?.add(b);
    adjacency[b]?.add(a);
  }
  for (const gone of input.removed.slice(0, LINKS_MAX)) {
    const a = indexOf.get(gone.source);
    const b = indexOf.get(gone.target);
    if (a !== undefined && b !== undefined && a !== b) removed.add(pair(a, b));
  }

  // Titles shared by more than one record cannot be named unambiguously.
  const titleCount = new Map<string, number>();
  for (const rec of recs) if (rec.titleKey) titleCount.set(rec.titleKey, (titleCount.get(rec.titleKey) ?? 0) + 1);
  const sameTitleCollection = (a: Rec, b: Rec) =>
    a.titleKey !== '' && a.titleKey === b.titleKey && a.item.collectionId === b.item.collectionId;
  const strongTitle = (rec: Rec) => rec.titleContent >= 2 && rec.titleKey.length >= 10;

  // Exact title mentions in field text, longest title first, unique titles only.
  const titleIndex = new Map<string, Rec[]>();
  for (const rec of recs) {
    const eligible =
      titleCount.get(rec.titleKey) === 1 &&
      rec.titleContent >= 2 &&
      rec.titleKey.length >= 7 &&
      rec.titleTokens.length <= 8;
    if (!eligible) continue;
    const first = prefix(rec.titleTokens, 0);
    const list = titleIndex.get(first);
    if (list) list.push(rec);
    else titleIndex.set(first, [rec]);
  }
  for (const list of titleIndex.values()) {
    list.sort((a, b) => b.titleTokens.length - a.titleTokens.length || a.i - b.i);
  }
  const mentions: [number, number][] = [];
  for (const rec of recs) {
    const hit = new Set<number>();
    const text = rec.body;
    for (let at = 0; at < text.length && hit.size < MENTIONS_PER_RECORD; at++) {
      const candidates = titleIndex.get(prefix(text, at));
      if (!candidates) continue;
      for (const target of candidates) {
        if (target.i === rec.i) continue;
        const length = target.titleTokens.length;
        if (!target.titleTokens.every((token, k) => text[at + k] === token)) continue;
        hit.add(target.i);
        at += length - 1;
        break;
      }
    }
    for (const target of hit) mentions.push([rec.i, target]);
  }
  const named = new Map<number, number>();
  for (const [, target] of mentions) named.set(target, (named.get(target) ?? 0) + 1);
  const mentionFlags = new Map<number, number>();
  for (const [from, target] of mentions) {
    if ((named.get(target) ?? 0) > MENTION_TARGET_MAX) continue;
    const key = pair(from, target);
    mentionFlags.set(key, (mentionFlags.get(key) ?? 0) | (from < target ? 1 : 2));
  }

  // Rare shared phrases and topics.
  const postings = new Map<string, { n: number; ids: number[] }>();
  for (const rec of recs) {
    for (const term of termsOf(rec)) {
      let entry = postings.get(term);
      if (!entry) postings.set(term, (entry = { n: 0, ids: [] }));
      entry.n++;
      if (entry.ids.length <= LIMITS.termDocs) entry.ids.push(rec.i);
    }
  }
  const shared = [...postings]
    .filter(([, entry]) => entry.n >= 2 && entry.n <= LIMITS.termDocs)
    .sort((a, b) => a[1].n - b[1].n || compare(a[0], b[0]));
  postings.clear();
  const weight = (term: string) => (term.includes(' ') ? 2 : 1);
  for (const [term, entry] of shared) for (const id of entry.ids) recs[id]?.rare.set(term, weight(term));

  const identityPostings = new Map<string, number[]>();
  const identityCount = new Map<string, number>();
  for (const rec of recs) {
    for (const id of rec.identities) {
      identityCount.set(id, (identityCount.get(id) ?? 0) + 1);
      const list = identityPostings.get(id);
      if (list) list.push(rec.i);
      else identityPostings.set(id, [rec.i]);
    }
  }

  const support = (a: Rec, b: Rec): Support => {
    const out: Support = { mention: mentionFlags.get(pair(a.i, b.i)) ?? 0, email: false, url: false, phrases: 0, topics: 0, score: 0, common: 0 };
    // Flags are stored lower-index first; re-express them from a's side.
    if (a.i > b.i && out.mention) out.mention = out.mention === 1 ? 2 : out.mention === 2 ? 1 : 3;
    for (const id of a.identities) {
      if (!b.identities.includes(id) || (identityCount.get(id) ?? 0) > LIMITS.identityDocs) continue;
      if (id.startsWith('e:')) out.email = true;
      else out.url = true;
    }
    const [small, large]: [Map<string, number>, Map<string, number>] = a.rare.size <= b.rare.size ? [a.rare, b.rare] : [b.rare, a.rare];
    for (const [term, w] of small) {
      if (!large.has(term)) continue;
      out.score += w;
      if (w === 2) out.phrases++;
      else out.topics++;
    }
    const [x, y]: [number, number] = (adjacency[a.i]?.size ?? 0) <= (adjacency[b.i]?.size ?? 0) ? [a.i, b.i] : [b.i, a.i];
    for (const k of adjacency[x] ?? []) {
      if (k !== y && adjacency[y]?.has(k) && (adjacency[k]?.size ?? 0) <= HUB_DEGREE) out.common++;
    }
    return out;
  };

  const eligiblePair = (a: Rec, b: Rec) =>
    a.i !== b.i &&
    a.item.synthetic === b.item.synthetic &&
    !connected.has(pair(a.i, b.i)) &&
    !removed.has(pair(a.i, b.i));

  // Connect: gather candidate pairs from rare terms, identities and mentions.
  const prelim = new Map<number, number>();
  const bump = (a: number, b: number, amount: number) => {
    const ra = recs[a];
    const rb = recs[b];
    if (!ra || !rb || !eligiblePair(ra, rb) || sameTitleCollection(ra, rb)) return;
    const key = pair(a, b);
    const current = prelim.get(key);
    if (current !== undefined) prelim.set(key, current + amount);
    else if (prelim.size < LIMITS.pairBudget) prelim.set(key, amount);
  };
  for (const [key] of mentionFlags) bump(Math.floor(key / n), key % n, 20);
  for (const [id, list] of identityPostings) {
    const held = identityCount.get(id) ?? 0;
    if (held < 2 || held > LIMITS.identityDocs) continue;
    for (let p = 0; p < list.length; p++) {
      for (let q = p + 1; q < list.length; q++) bump(list[p] as number, list[q] as number, id.startsWith('e:') ? 12 : 6);
    }
  }
  for (const [term, entry] of shared) {
    for (let p = 0; p < entry.ids.length; p++) {
      for (let q = p + 1; q < entry.ids.length; q++) bump(entry.ids[p] as number, entry.ids[q] as number, weight(term));
    }
  }
  const top = [...prelim].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, LIMITS.examined);
  prelim.clear();

  const connects: Scored[] = [];
  for (const [key] of top) {
    const a = recs[Math.floor(key / n)];
    const b = recs[key % n];
    if (!a || !b) continue;
    const s = support(a, b);
    const corroborated = s.common >= 1 || s.mention !== 0;
    const sharedOk = s.score >= 5 || (s.score >= 3 && corroborated);
    if (!s.mention && !s.email && !s.url && !sharedOk) continue;
    // Orient by who names whom; otherwise by id.
    const flip = s.mention === 2;
    const [left, right]: [Rec, Rec] = flip ? [b, a] : [a, b];
    const mention = flip ? 1 : s.mention;
    const evidence: Fact[] = [];
    let strong = s.email && (identityCount.get(a.identities.find((id) => id.startsWith('e:') && b.identities.includes(id)) ?? '') ?? 0) === 2;
    if (mention) {
      evidence.push({ kind: 'mention', value: mention === 3 ? 'mutual' : 'left-names-right' });
      const solid = (mention & 1 && strongTitle(right)) || (mention & 2 && strongTitle(left));
      if (solid) {
        evidence.push({ kind: 'title', value: 'unique-multiword' });
        strong = true;
      }
    }
    if (s.email) evidence.push({ kind: 'shared', value: 'email' });
    if (s.url) evidence.push({ kind: 'shared', value: 'url' });
    if (sharedOk) evidence.push({ kind: 'shared', value: s.phrases ? `phrases:${Math.min(s.phrases, 9)}` : `topics:${Math.min(s.topics, 9)}` });
    if (s.common) evidence.push({ kind: 'neighbor', value: `common:${Math.min(s.common, 9)}` });
    const score =
      (mention ? 10 + (mention === 3 ? 4 : 0) : 0) + (s.email ? 9 : 0) + (s.url ? 5 : 0) + (sharedOk ? s.score : 0) + Math.min(s.common, 3) * 1.5 + (strong ? 100 : 0);
    connects.push({ finding: { kind: 'connect', left: { ...left.item }, right: { ...right.item }, strong, evidence }, score });
  }
  const connectFindings = select(connects);

  // Duplicates: identical titles within one collection (chained so no record repeats more than twice).
  const groups = new Map<string, Rec[]>();
  for (const rec of recs) {
    if (rec.titleTokens.filter(content).length < 1) continue;
    const key = `${rec.item.collectionId}\u0000${rec.item.synthetic}\u0000${rec.titleKey}`;
    const list = groups.get(key);
    if (list) list.push(rec);
    else groups.set(key, [rec]);
  }
  const duplicates: Scored[] = [];
  for (const group of groups.values()) {
    for (let k = 0; k + 1 < Math.min(group.length, DUPLICATE_GROUP_MAX); k++) {
      const a = group[k] as Rec;
      const b = group[k + 1] as Rec;
      if (connected.has(pair(a.i, b.i)) || removed.has(pair(a.i, b.i))) continue;
      const evidence: Fact[] = [{ kind: 'duplicate', value: 'same-title' }];
      const sameBody = a.bodyKey !== '' && a.bodyKey === b.bodyKey;
      if (sameBody) evidence.push({ kind: 'duplicate', value: 'same-content' });
      const s = support(a, b);
      if (s.email) evidence.push({ kind: 'shared', value: 'email' });
      duplicates.push({
        finding: { kind: 'duplicate', left: { ...a.item }, right: { ...b.item }, strong: false, evidence },
        score: 1 + (sameBody ? 2 : 0) + (s.email ? 1 : 0),
      });
    }
  }
  const duplicateFindings = select(duplicates);

  // Gaps: empty records and substantial records with no links that no suggestion already covers.
  const covered = new Set<string>();
  for (const finding of connectFindings) {
    covered.add(finding.left.id);
    if (finding.right) covered.add(finding.right.id);
  }
  const gaps: Scored[] = [];
  for (const rec of recs) {
    const empty = rec.size === 0 && rec.body.every((token) => token === '');
    const isolated = !linkedIds.has(rec.item.id) && rec.size + rec.titleContent >= 3 && !covered.has(rec.item.id);
    if (!empty && !isolated) continue;
    const evidence: Fact[] = [];
    if (isolated) evidence.push({ kind: 'isolated', value: 'no-links' });
    if (empty) evidence.push({ kind: 'missing', value: 'content' });
    gaps.push({
      finding: { kind: 'gap', left: { ...rec.item }, strong: false, evidence },
      score: (isolated ? 2 + Math.min(rec.size, 200) / 200 : 0) + (empty ? 1 : 0),
    });
  }
  const gapFindings = select(gaps);

  // Verify: existing direct links that are unlabelled and unsupported, or whose records changed since.
  const verifies: Scored[] = [];
  const seen = new Set<number>();
  const links = [...input.links.slice(0, LINKS_MAX)].sort(
    (x, y) => compare(x.source, y.source) || compare(x.target, y.target)
  );
  for (const link of links) {
    const direct = link.direct;
    const a = indexOf.get(link.source);
    const b = indexOf.get(link.target);
    if (!direct || a === undefined || b === undefined || a === b) continue;
    const left = recs[a];
    const right = recs[b];
    if (!left || !right || left.item.synthetic !== right.item.synthetic) continue;
    const key = pair(a, b);
    if (seen.has(key) || removed.has(key)) continue;
    seen.add(key);
    const evidence: Fact[] = [];
    const leftEdited = left.item.revision > direct.revision;
    const rightEdited = right.item.revision > direct.revision;
    if (leftEdited || rightEdited) {
      evidence.push({ kind: 'changed', value: leftEdited && rightEdited ? 'both-edited' : leftEdited ? 'left-edited' : 'right-edited' });
    }
    let weak = false;
    if (!direct.label.trim()) {
      const s = support(left, right);
      const reciprocal = directed.has(`${link.target}\u0000${link.source}`);
      weak = !reciprocal && !s.mention && !s.email && !s.url && s.score < 3 && s.common === 0;
      if (weak) evidence.push({ kind: 'missing', value: 'label' }, { kind: 'missing', value: 'support' });
    }
    if (!evidence.length) continue;
    verifies.push({
      finding: {
        kind: 'verify',
        left: { ...left.item },
        right: { ...right.item },
        strong: false,
        evidence,
        link: { id: direct.id, revision: direct.revision, label: direct.label },
      },
      score: (leftEdited || rightEdited ? 3 : 0) + (weak ? 2 : 0),
    });
  }
  const verifyFindings = select(verifies);

  return [...connectFindings, ...duplicateFindings, ...gapFindings, ...verifyFindings];
}
