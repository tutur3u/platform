import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import { backUpDatabase } from '../src/db/upgrade-backup';
import type { Field } from '../src/domain/fields';
import { IdentityService } from '../src/mind/identity';
import { cleanName, Names } from '../src/mind/names';
import type { Identity } from '../src/mind/types';
import { ReviewService } from '../src/review/service';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const FIELDS: Field[] = [{ key: 'title', label: 'Title', type: 'text' }, { key: 'body', label: 'Body', type: 'longtext' },
  { key: 'owner', label: 'Owner', type: 'text' }, { key: 'source', label: 'Source', type: 'text' }];

describe('names in a record', () => {
  const names = new Names(['kimsample', 'moss', 'Kim Sample', 'c++er'.replace('++', '-')]);
  const kind = (data: Record<string, string>) => { const found = names.find(FIELDS, data); return found && `${found.kind} ${found.name}`; };

  test('an owner field, a line, a byline and an address each count', () => {
    expect(kind({ owner: '@KimSample' })).toBe('owner kimsample');
    expect(kind({ owner: 'Lee Wong, Kim Sample <kim@example.com>' })).toBe('owner Kim Sample');
    expect(kind({ body: '# Lantern\n\n**Author:** kimsample' })).toBe('owner kimsample');
    expect(kind({ body: '  "author": "Kim Sample <kim@example.com>",' })).toBe('owner Kim Sample');
    expect(kind({ body: 'authors:\n  - leewong\n  - kimsample\nyear: 2026' })).toBe('owner kimsample');
    expect(kind({ body: 'Tác giả: Kim Sample' })).toBe('owner Kim Sample');
    expect(kind({ body: 'by @kimsample' })).toBe('owner kimsample');
    expect(kind({ source: 'https://github.com/KimSample/lantern/issues/4' })).toBe('address kimsample');
    expect(kind({ title: 'kimsample/lantern' })).toBe('repository kimsample');
    expect(kind({ source: 'git@github.com:kimsample/lantern.git' })).toBe('address kimsample');
    expect(kind({ body: 'See https://github.com/kimsample/lantern for the plan.' })).toBe('link kimsample');
    expect(kind({ body: 'Tác giả: Kim Sample'.normalize('NFD') })).toBe('owner Kim Sample');
    expect(kind({ owner: '@kimsample, who also waters the plants by the door' })).toBe('owner kimsample');
  });

  test('an address inside something else is only a link', () => {
    for (const source of ['https://evil.example/?u=github.com/kimsample/x', 'https://evil.example/github.com/kimsample', 'Problem with github.com/kimsample/x', 'https://github.com/kimsample/x is broken'])
      expect([source, kind({ source })]).toEqual([source, 'link kimsample']);
    expect(kind({ source: 'https://github.com@evil.example/kimsample' })).toBeUndefined();
  });

  test('"by name" counts only alone in its paragraph, and without an @ it is only a byline', () => {
    for (const [body, found] of [
      ['# Lantern\nby @kimsample\n\nA light for the harbour.', 'owner kimsample'], ['Intro.\n\n*Written by @kimsample*\n', 'owner kimsample'], ['Đèn lồng\n\nviết bởi @kimsample', 'owner kimsample'],
      ['by Kim Sample', 'byline Kim Sample'], ['# Lantern\n\nby moss', 'byline moss'], ['# Đèn lồng\nbởi Kim Sample', 'byline Kim Sample'],
    ] as const) expect([body, kind({ body })]).toEqual([body, found]);
  });

  test('an ordinary sentence never names an owner', () => {
    for (const body of [
      'The wall was covered\nby moss, ferns and stones.', 'The wall was covered\nby moss', 'The wall was covered\nby moss\nand ferns.', 'by moss\nand ferns the wall was covered.', 'By moss, ferns and stones.',
      'By Friday, @kimsample and Lee must reply', 'By Friday, @kimsample', 'by @kimsample and Lee, who must reply', 'Written by the sea, moss and all.', 'Created by hand; moss',
      'Bức tường phủ đầy\nbởi moss, dương xỉ và đá.', 'Bức tường phủ đầy\nbởi moss', 'Bởi moss, dương xỉ và đá nên tường ẩm.', 'Bởi vậy, @kimsample và Lee phải trả lời', 'Viết bởi biển, moss và gió.',
      'Owner: whoever finds it by the river, moss and all', 'Owner: the team decides on Friday, @kimsample and Lee must reply', 'Chủ: ai tìm thấy nó bên bờ sông, moss và đá',
      'Authors:\n- everyone who came to the river, moss and all',
    ]) expect([body, kind({ body })]).toEqual([body, undefined]);
  });

  test('reading takes time in proportion to the text, whatever it holds', () => {
    const parts = ['- chủ:\n', '- owner:\n', '* **Authors:**\n', 'owner:\n- x\n', 'owner:\n\n', '- x\n', 'by \n\n', 'by ', 'owner: ', 'owner:', ':', ' ', '\t', '\n', '\r', '\u2028', '\u00a0', '<', '<>', '<(', '(', ')', '[', '{', '"', "'", '`', '*', '* ', '_', '-', '- ', '#', '>', '@', '@kimsample', '@kimsample ',
      ',', ', and ', ' và ', ';', '|', '/', '.', '.git', 'www.', 'gist.', 'github.com/', 'github.com/kimsample', 'https://', 'git@', 'datasets/', 'kimsample-', 'kimsample.', 'kimsample/', 'Kim Sample ', 'moss', 'moss ', 'a', 'a ', 'a.', 'ủ', 'u\u0309', '\u0309', '😀',
      '\u0301\u0323', '\u031b\u0323', '\u0323\u031b\u0301', 'e\u0301\u0323', '\u0327\u0301\u0345'];
    const ends = ['', '\u0000', '\nowner: @lee'];
    const starts = ['', 'owner:', 'owner:\n- ', 'by ', 'https://github.com/kimsample/'];
    // A busy computer can hold up one reading, so a slow one is measured again, up to three times.
    const quickest = (limit: number, read: () => void) => {
      let best = Infinity;
      for (let turn = 0; turn < 3 && best > limit; turn++) { const from = performance.now(); read(); best = Math.min(best, performance.now() - from); }
      return best;
    };
    const slow = (size: number, limit: number) => {
      for (const part of parts) for (const start of starts) for (const end of ends) {
        const text = start + part.repeat(Math.ceil(size / part.length)) + end;
        const took = quickest(limit, () => {
          names.find(FIELDS, { title: text, body: text, owner: text, source: text });
          names.asWords(text);
        });
        if (took > limit) return { part, start, end, size, took };
      }
      // Marks of one kind, then as many of another, on one letter.
      for (const [one, two] of [['\u0301', '\u0323'], ['\u0323', '\u031b'], ['\u0345', '\u0334']] as const) for (const start of starts) {
        const text = `${start}a${one.repeat(size / 2)}${two.repeat(size / 2)}`;
        const took = quickest(limit, () => {
          names.find(FIELDS, { title: text, body: text, owner: text, source: text });
          names.asWords(text);
          cleanName(text);
        });
        if (took > limit) return { one, two, start, size, took };
      }
      return undefined;
    };
    // The longest text a record can hold, then ten times that: a cost that grew with the square would be a hundred times more.
    expect(slow(20_000, 250)).toBeUndefined();
    expect(slow(200_000, 1_000)).toBeUndefined();
  }, 60_000);

  test('other words beside a name leave a doubt, and an address does not', () => {
    const doubt = (owner: string) => { const found = names.find(FIELDS, { owner }); return found?.kind === 'owner' && Boolean(found.doubt); };
    for (const owner of ['(formerly) @kimsample', '@kimsample (left), Lee', '<not> @kimsample', '@kimsample, no longer the owner since May, ask Lee', 'Kim Sample (until May)', '@kimsample (trước đây)', '@kimsample (ex/left)', '@kimsample (former@2024)', '@kimsample (left.work)'])
      expect([owner, kind({ owner })?.split(' ')[0], doubt(owner)]).toEqual([owner, 'owner', true]);
    for (const owner of ['@kimsample', 'Kim Sample <kim@example.com>', 'Lee, @kimsample (https://github.com/kimsample)', '@kimsample (github.com/kimsample)', 'Kim Sample (@kimsample)', 'Kim Sample (mailto:kim@example.com)']) expect([owner, kind({ owner })?.split(' ')[0], doubt(owner)]).toEqual([owner, 'owner', false]);
    expect(kind({ owner: 'https://github.com/kimsample (formerly)' })).toBe('link kimsample');
  });

  test('part of a word, another person or a plain mention never counts', () => {
    for (const data of [
      { owner: 'kimsampler' }, { owner: 'kimsample-labs' }, { owner: 'the.kimsample' }, { owner: 'not kimsample' }, { owner: 'mossy' },
      { source: 'https://github.com/kimsample-labs/lantern' }, { source: 'https://github.com/kimsample.lee/x' }, { source: 'https://notgithub.com/kimsample/x' }, { source: 'https://github.com/leewong/kimsample' },
      { title: 'kimsample' }, { title: 'moss/fern/stone' }, { body: 'Ask @kimsample about the harbour.' }, { body: 'The moss grows by the owner of the house: moss.' },
      { body: 'by moss and stones along the river' }, { source: '/Users/kimsample/notes/plan.md' }, { source: 'kimsample@example.com' },
    ] as Record<string, string>[]) expect([data, kind(data)]).toEqual([data, undefined]);
  });

  test('a name is cleaned, and what cannot be one is refused', () => {
    expect(['@kimsample', 'https://github.com/kimsample/', ' Kim  Sample ', 'kim.sample', '_kim_', 'Nguyễn An'].map(cleanName)).toEqual(['kimsample', 'kimsample', 'Kim Sample', 'kim.sample', '_kim_', 'Nguyễn An']);
    expect(['', '@', 'k', 'a|b', '.*', '(kim)', 'kim\nsample/x', 'x'.repeat(61)].map(cleanName)).toEqual(Array(8).fill(undefined));
  });
});

describe('suggestions from names', () => {
  let store: Store;
  let links: RelationshipStore;
  let review: ReviewService;
  let identity: IdentityService;
  let me: string;
  beforeEach(() => {
    store = new Store(openDatabase(':memory:'));
    links = new RelationshipStore(store.db, store.links);
    review = new ReviewService(store, links);
    identity = new IdentityService(store, links, () => 'en');
    me = store.createRecords('default-contacts', [{ name: 'Kim Sample' }])[0]!.id;
  });
  afterEach(() => store.db.close());
  const note = (title: string, body: string) => store.createRecords('default-notes', [{ title, body }])[0]!.id;
  const items = () => review.report().items;

  test('each record that names the person is suggested once, with the reason, and follows later changes', () => {
    const mine = note('Lantern', 'Owner: @kimsample');
    note('Harbour', 'Ask @kimsample');
    identity.save({ record: me, names: ['kimsample'] });
    identity.check();
    expect(items()).toHaveLength(1);
    expect(items()[0]).toMatchObject({ kind: 'connect', confidence: 'clear', label: 'owner', left: { id: mine }, right: { id: me }, reason: '@kimsample is one of your names, given here as the owner or author.' });
    const key = items()[0]!.key;
    identity.check();
    expect(items().map((item) => item.key)).toEqual([key]);
    expect(identity.get().result).toMatchObject({ records: 2, found: 1, waiting: 1, linked: 0, more: 0, partial: false });
    const later = note('Paper boats', 'Author: kimsample');
    store.updateRecord(mine, { title: 'Lantern', body: 'Owner: @leewong' });
    identity.check();
    expect(items().map((item) => item.left.id)).toEqual([later]);
  });

  test('a refused or removed link never comes back, and an accepted one is counted', () => {
    const [refused, removed, accepted] = ['A', 'B', 'C'].map((title) => note(title, 'Owner: @kimsample'));
    identity.save({ record: me, names: ['kimsample'] });
    identity.check();
    const key = (id?: string) => items().find((item) => item.left.id === id)!.key;
    review.change({ action: 'dismiss', keys: [key(refused)] });
    const { undo } = review.change({ action: 'apply', keys: [key(removed)] });
    review.change({ action: 'apply', keys: [key(accepted)] });
    review.change({ action: 'undo', keys: undo!.keys });
    identity.check();
    expect(items()).toEqual([]);
    expect(links.edges().map((edge) => [edge.source, edge.target, edge.label])).toEqual([[accepted!, me, 'owner']]);
    expect(identity.get().result).toMatchObject({ found: 3, waiting: 0, linked: 1 });
  });

  test('an ordinary word, and a name someone else has too, are only possible and say why', () => {
    for (let i = 0; i < 40; i++) note(`Walk ${i}`, 'Soft moss under the trees');
    for (let i = 0; i < 40; i++) note(`List ${i}`, 'Owner: moss');
    const sure = note('Sure', 'Owner: @moss');
    identity.save({ record: me, names: ['moss'] });
    identity.check();
    expect(items().filter((item) => item.confidence === 'clear').map((item) => item.left.id)).toEqual([sure]);
    expect(items()).toHaveLength(31);
    expect(items().at(-1)!.reason).toContain('common word');
    expect(identity.get().result).toMatchObject({ found: 31, more: 10 });
    store.createRecords('default-contacts', [{ name: 'Lee Tran' }]);
    const shared = note('Shared', 'Owner: Lee');
    identity.save({ names: ['Lee'] });
    identity.check();
    expect(items().map((item) => [item.left.id, item.confidence])).toEqual([[shared, 'possible']]);
    expect(items()[0]!.reason).toContain('another contact has it too');
    expect(items()[0]!.reason).not.toContain('Tran');
  });

  test('a byline, a title and a link are only possible, and a new language reaches what still waits', () => {
    let locale: 'en' | 'vi' = 'en';
    const both = new IdentityService(store, links, () => locale);
    note('Lantern', 'by kimsample');
    note('kimsample/harbour', '');
    note('Boats', 'See https://github.com/kimsample/boats');
    both.save({ record: me, names: ['kimsample'] });
    both.check();
    expect(items().map((item) => item.confidence)).toEqual(['possible', 'possible', 'possible']);
    expect(new Set(items().map((item) => item.reason)).size).toBe(3);
    locale = 'vi';
    both.check();
    expect(items()).toHaveLength(3);
    for (const item of items()) expect([item.label, item.reason.includes('một tên của bạn')]).toEqual(['chủ sở hữu', true]);
  });

  test('a contact edited long ago still counts in a workspace with more records than are read at once', () => {
    store.db.query('UPDATE records SET updated_at = 1 WHERE id = ?').run(me);
    for (let i = 0; i < 31; i++) store.createRecords('default-notes', Array.from({ length: 100 }, (_, n) => ({ title: `Note ${i}.${n}` })));
    const mine = note('Lantern', 'Owner: @kimsample');
    identity.save({ record: me, names: ['kimsample'] });
    identity.check();
    expect(items().map((item) => item.left.id)).toEqual([mine]);
    expect(identity.get().result).toMatchObject({ records: 2_999, partial: true });
  });

  test('a namesake older than the records that are read still means asking, and so does a word that may be common there', () => {
    const [namesake] = store.createRecords('default-contacts', [{ name: 'Tran, Kim' }]);
    store.db.query('UPDATE records SET updated_at = 1 WHERE id = ?').run(namesake!.id);
    for (let i = 0; i < 31; i++) store.createRecords('default-notes', Array.from({ length: 100 }, (_, n) => ({ title: `Note ${i}.${n}` })));
    const shared = note('Shared', 'Owner: Kim');
    const word = note('Word', 'Owner: moss');
    const whole = note('Whole', 'Owner: Kim Sample');
    const at = note('At', 'Owner: @moss');
    const left = note('Left', 'Owner: @moss (left)');
    identity.save({ record: me, names: ['Kim', 'moss', 'Kim Sample'] });
    identity.check();
    expect(identity.get().result).toMatchObject({ partial: true });
    const seen = Object.fromEntries(items().map((item) => [item.left.id, [item.confidence, item.reason]]));
    expect(Object.keys(seen)).toHaveLength(5);
    expect(seen[shared]).toEqual(['possible', expect.stringContaining('another contact has it too')]);
    expect(seen[word]).toEqual(['possible', expect.stringContaining('older records')]);
    expect(seen[left]).toEqual(['possible', expect.stringContaining('other words beside it')]);
    expect(seen[whole]).toEqual(['clear', 'Kim Sample is one of your names, given here as the owner or author.']);
    expect(seen[at]).toEqual(['clear', '@moss is one of your names, given here as the owner or author.']);
    // The same without the older namesake.
    store.deleteRecord(namesake!.id);
    store.updateRecord(shared, { title: 'Shared', body: 'Owner: Kim Sample' });
    identity.check();
    expect(items().find((item) => item.left.id === shared)?.confidence).toBe('clear');
  });

  test('a namesake is found however the contact is written, and a longer word is not one', () => {
    const shared = note('Shared', 'Owner: k2');
    identity.save({ record: me, names: ['k2'] });
    const [other] = store.createRecords('default-contacts', [{ name: 'Lee' }]);
    const asks = (name: string) => { store.updateRecord(other!.id, { name }); identity.check(); return items().find((item) => item.left.id === shared)?.confidence; };
    for (const name of ['@k2', 'k2.', 'k2: mum', 'k2\u2019s mum', "k2's mum", 'k2-tran', 'k2&Lee', '[k2]', 'Lee\uff0ck2', 'K2']) expect([name, asks(name)]).toEqual([name, 'possible']);
    for (const name of ['k23', 'ak2', 'k 2', 'Lee']) expect([name, asks(name)]).toEqual([name, 'clear']);
  });

  // Notes the check linked to the contact, every other one pointing the other way.
  const linkNotes = (count: number, removed = 0) => {
    const ids: string[] = [];
    for (let left = count; left > 0; left -= 1_000)
      ids.push(...store.createRecords('default-notes', Array.from({ length: Math.min(left, 1_000) }, (_, n) => ({ title: `Note ${left}.${n}` }))).map((record) => record.id));
    const made = ids.map((id) => `connect.clear.${id}`);
    store.db.transaction(() => ids.forEach((id, index) => {
      store.db.query("INSERT INTO mind_ideas (id, source_id, target_id, label, reason, state, created_at) VALUES (?, ?, ?, 'owner', '', 'accepted', 1)").run(made[index]!, id, me);
      const [from, to] = index % 2 ? [id, me] : [me, id];
      store.db.query("INSERT INTO record_relationships (id, source_id, target_id, label, origin, status, created_at, updated_at) VALUES (?, ?, ?, 'owner', 'user', ?, 1, 1)").run(crypto.randomUUID(), from, to, index < removed ? 'removed' : 'active');
    }))();
    return { ids, made };
  };
  const saveResult = (made: string[]) => store.setSetting('mind.identity.result', JSON.stringify({ at: 1, records: made.length, made, more: 0, partial: false }));

  test('the count of linked records leaves out deleted ones and removed links', () => {
    const { ids, made } = linkNotes(6_000, 10);
    saveResult(made);
    store.db.query('UPDATE records SET deleted = 1 WHERE id IN (?, ?)').run(ids[20]!, ids[21]!);
    expect(identity.get().result).toMatchObject({ found: 6_000, linked: 5_988 });
  }, 30_000);

  test('counting linked records takes time in proportion to their number', () => {
    const quickest = () => Math.min(...Array.from({ length: 5 }, () => { const from = performance.now(); identity.get(); return performance.now() - from; }));
    const { made } = linkNotes(1_000);
    saveResult(made);
    const few = quickest();
    saveResult([...made, ...linkNotes(7_000).made]);
    expect(identity.get().result).toMatchObject({ found: 8_000, linked: 8_000 });
    // Eight times as many. Searching all links again for each record would take about 64 times as long.
    expect(quickest() / few).toBeLessThan(30);
  }, 30_000);

  test('choosing someone else, or taking a name away, drops what still waits', () => {
    note('Lantern', 'Owner: @kimsample');
    identity.save({ record: me, names: ['kimsample'] });
    identity.check();
    expect(items()).toHaveLength(1);
    identity.save({ names: [] });
    identity.check();
    expect(items()).toEqual([]);
    identity.save({ names: ['kimsample'] });
    identity.check();
    identity.save({ record: null });
    identity.check();
    expect([items(), identity.get().result]).toEqual([[], null]);
  });
});

describe('the identity route', () => {
  let data: ReturnType<typeof temporaryHome>;
  let app: ReturnType<typeof openApp>;
  beforeEach(() => { data = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
  afterEach(() => { app.close(); data.cleanup(); });
  const call = <T>(method: string, body?: unknown) => dispatch(app.routes, new Request('http://localhost/api/mind/identity', {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })) as Promise<T>;
  const settled = async () => { for (let i = 0; i < 100; i++) { const now = await call<Identity>('GET'); if (!now.checking) return now; await Bun.sleep(5); } throw new Error('still checking'); };

  test('only a live contact can be the person, and anything unexpected is refused without a change', async () => {
    const [note] = app.store.createRecords('default-notes', [{ title: 'Lantern' }]);
    const [gone] = app.store.createRecords('default-contacts', [{ name: 'Gone' }]);
    app.store.deleteRecord(gone!.id);
    for (const body of [{ record: note!.id }, { record: gone!.id }, { record: 'nobody' }, { record: 'mind-profile-me' }, { record: '../x' }, { record: 5 }, { names: ['a|b'] }, { names: Array(21).fill('kimsample') },
      { name: '' }, { name: 'Kim', record: null }, { names: ['kim'], extra: true }, []]) expect(call('PUT', body)).rejects.toThrow();
    expect(await call<Identity>('GET')).toEqual({ record: null, names: [], checking: false, result: null });
  });

  test('a contact is made from a name, links wait for a yes, and only a setting changes that', async () => {
    app.store.createRecords('default-notes', [{ title: 'Lantern', body: 'Owner: @kimsample' }, { title: 'Harbour', body: 'See github.com/kimsample/harbour' }]);
    const made = await call<Identity>('PUT', { name: 'Kim Sample' });
    expect(app.store.getRecord(made.record!.id)).toMatchObject({ collectionId: 'default-contacts', data: { name: 'Kim Sample' } });
    expect((await call<Identity>('PUT', { names: ['@kimsample'] })).checking).toBe(true);
    expect(await settled()).toMatchObject({ names: ['kimsample'], result: { found: 2, waiting: 2, linked: 0 } });
    await app.mind.run(true);
    expect((await settled()).result).toMatchObject({ waiting: 2, linked: 0 });
    app.mind.configure({ autonomy: 'clear' });
    await app.mind.run(true);
    expect((await settled()).result).toMatchObject({ waiting: 1, linked: 1 });
    expect(app.mind.timeline.list({ kind: 'linked' })[0]).toMatchObject({ undoable: true, detail: 'owner', other: { id: made.record!.id } });
  });

  test('linking on its own goes on until nothing is held back', async () => {
    for (let i = 0; i < 7; i++) app.store.createRecords('default-notes', Array.from({ length: 100 }, (_, n) => ({ title: `Note ${i}.${n}`, body: 'Owner: @kimsample' })));
    app.mind.configure({ autonomy: 'clear' });
    await call('PUT', { name: 'Kim Sample' });
    await call('PUT', { names: ['kimsample'] });
    await settled();
    await app.mind.run(true);
    expect((await settled()).result).toMatchObject({ found: 700, linked: 700, waiting: 0, more: 0 });
  }, 30_000);

  test('it is part of a backup', async () => {
    await call('PUT', { name: 'Kim Sample' });
    await call('PUT', { names: ['kimsample'] });
    await settled();
    const { Database } = await import('bun:sqlite');
    const copy = new Database(backUpDatabase(data.home)!, { readonly: true });
    expect((copy.query("SELECT value FROM meta WHERE key = 'setting.mind.identity'").get() as { value: string }).value).toContain('kimsample');
    copy.close();
  });
});
