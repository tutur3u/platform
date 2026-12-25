import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { beginAnew, noDatabase, summary } from '../src/main/takeover/text.ts';
import {
  aDatabase,
  aHome,
  aLumen,
  aNote,
  answerIn,
  aTakeover,
  count,
  ID,
  NOW,
  onAMac,
  pictureOf,
  sha,
} from './takeover-help.ts';

/** A first start of Lumen here ended before it had a database. */
function aFirstStart(t: test.TestContext) {
  const home = aHome(t);
  aLumen(home);
  const all = aTakeover(home);
  const data = join(all.folder, 'data');
  const put = (name: string, text: string) => {
    mkdirSync(join(data, name, '..'), { recursive: true });
    writeFileSync(join(data, name), text);
  };
  writeFileSync(join(all.folder, 'port'), '50000');
  put(`sample-packs/${'a'.repeat(64)}.zip`, 'zip');
  put('.DS_Store', 'x');
  for (const end of ['', '-wal', '-journal']) put(`lumen.db${end}`, '');
  put('lumen.db-shm', 'x');
  // Its process is gone.
  const lock = { pid: 2 ** 30, at: Date.now(), alone: true };
  put('lumen.instance.lock', JSON.stringify(lock));
  put('lumen.instance.lock.0123456789ab.tmp', '');
  return { ...all, home, data, put };
}

test(
  'a first start that ended before its database leaves room',
  onAMac,
  async (t) => {
    // It can end while the journal of the new, still empty file is written.
    for (const journal of ['', 'x']) {
      const { run, takeover, asked, put } = aFirstStart(t);
      put('lumen.db-journal', journal);
      assert.equal(await run(), null);
      assert.equal(takeover.isPlaced, true);
      // Only whether to copy.
      assert.equal(asked.length, 1);
    }
  }
);

test('the words about a lost database keep an older copy whole', () => {
  for (const [language, stays, goes, kept] of [
    [
      'en',
      /that very file, put it back, leave “lumen\.db-wal” and “lumen\.db-shm”/,
      /older copy.*first copy the whole folder “Lumen\/data”.*even if you restored it later\. Its own AI keys .*enter them again\. Then move “lumen\.db-wal” and “lumen\.db-shm” out of “Lumen\/data”/,
      /Don’t delete them.*empty “lumen\.db” is still there, move it out too/,
    ],
    [
      'vi',
      /chính tệp đó.*để nguyên “lumen\.db-wal” và “lumen\.db-shm” tại chỗ/,
      /bản sao cũ hơn.*trước khi làm bất cứ việc gì khác, hãy sao chép cả thư mục “Lumen\/data”.*đã khôi phục dự án đó\. .*khóa AI riêng.*phải nhập lại\. Sau khi sao chép xong, hãy chuyển “lumen\.db-wal” và “lumen\.db-shm” ra khỏi thư mục gốc “Lumen\/data”/,
      /Đừng xóa hai tệp này.* tệp “lumen\.db” trống, hãy chuyển cả/,
    ],
  ] as const)
    for (const { detail } of [noDatabase(language), beginAnew(language)])
      for (const words of [stays, goes, kept])
        assert.match(detail ?? '', words);
});

test(
  'a lost database is said, and nothing takes its place',
  onAMac,
  async (t) => {
    /** After the click in Lumen, at a start and asked for in the menu. */
    const check = async (
      what: string,
      { home, data, folder }: { home: string; data: string; folder: string },
      isSaidByLumen: boolean
    ) => {
      const before = pictureOf(data);
      const result = aNote(home, { id: `${ID.slice(0, -1)}9` });
      const { run, takeover, asked, answer, orders } = aTakeover(home);
      // Lumen's own page says it, or it stays closed until the person decides.
      answer.button = 0;
      assert.equal(await run(), isSaidByLumen ? null : 'lost', what);
      assert.equal(asked.length, isSaidByLumen ? 0 : 1, what);
      const { state, records } = answerIn(result);
      assert.deepEqual({ state, records }, { state: 'failed', records: 0 });
      answer.button = 1;
      assert.equal(await run(), null, what);
      assert.equal(asked.length, isSaidByLumen ? 0 : 2, what);
      for (const { detail, buttons } of asked) {
        assert.deepEqual(buttons, ['Leave it closed', 'Begin anew'], what);
        assert.match(detail ?? '', /Lumen opens empty here/, what);
        assert.match(detail ?? '', /other files stay/, what);
      }
      assert.equal(await takeover.offer(true), false, what);
      assert.equal(asked.length, isSaidByLumen ? 1 : 3, what);
      assert.doesNotMatch(asked.at(-1)?.detail ?? '', /opens empty/, what);
      for (const { message, detail } of asked) {
        assert.match(message, /database .* is missing or empty/, what);
        assert.doesNotMatch(detail ?? '', /already/, what);
      }
      assert.equal(orders.length, 0, what);
      assert.deepEqual(pictureOf(data), before, what);
      assert.ok(!readdirSync(folder).some((n) => n.startsWith('data.')), what);
    };
    // Lumen writes the first two only once it has a database.
    for (const [name, isSaidByLumen] of [
      ['session-token', true],
      ['key-generations.json', true],
      ['lumen.db-wal', true],
      [`raw/${sha('one')}`, true],
      [`projects/${ID}/raw/one`, true],
      ['lumen.pid', false],
      ['logs.db', false],
      ['desktop.lock', false],
      ['.something', false],
      ['something-new', false],
    ] as const) {
      const start = aFirstStart(t);
      start.put(name, name === 'lumen.pid' ? `{"pid":${2 ** 30}}` : 'x');
      await check(name, start, isSaidByLumen);
    }
    // Also when the separate Lumen is not on this Mac any more.
    const alone = aFirstStart(t);
    alone.put('logs.db', 'x');
    rmSync(join(alone.home, 'Library'), { recursive: true });
    alone.answer.button = 0;
    assert.equal(await alone.run(), 'lost');
    assert.equal(alone.asked.length, 1);
    // A database that lies elsewhere is not lost. Nor is it free, even if it
    // looks unused: what was saved last lies beside the real file.
    const linked = aFirstStart(t);
    aDatabase(join(linked.home, 'elsewhere'), { records: [] }).close();
    rmSync(join(linked.data, 'lumen.db'));
    symlinkSync(
      join(linked.home, 'elsewhere/lumen.db'),
      join(linked.data, 'lumen.db')
    );
    assert.equal(await linked.takeover.offer(true), false);
    assert.match(linked.asked[0]?.detail ?? '', /already has data, or/);
    // One that leads to nothing, or to an empty file, holds nothing.
    for (const isEmpty of [false, true]) {
      const dead = aFirstStart(t);
      const target = join(dead.home, 'elsewhere.db');
      if (isEmpty) writeFileSync(target, '');
      rmSync(join(dead.data, 'lumen.db'));
      symlinkSync(target, join(dead.data, 'lumen.db'));
      dead.answer.button = 0;
      assert.equal(await dead.run(), 'lost');
      assert.equal(dead.orders.length, 0);
      assert.equal(existsSync(target), isEmpty);
    }

    const anApp = () => {
      const home = aHome(t);
      aLumen(home);
      const all = aTakeover(home);
      return { ...all, home, data: join(all.folder, 'data') };
    };
    // No database at all, but saved keys.
    const withKeys = anApp();
    mkdirSync(withKeys.data);
    for (const name of ['key-slots.json', 'key-generations.json'])
      writeFileSync(join(withKeys.data, name), '{}');
    await check('keys', withKeys, true);
    // A copy from Lumen that lost its database.
    const copied = anApp();
    assert.equal(await copied.run(), null);
    copied.takeover.opened();
    copied.takeover.told();
    writeFileSync(join(copied.data, 'session-token'), 'x');
    rmSync(join(copied.data, 'lumen.db'));
    await check('copy', copied, true);
    // The same copy, with a link to a disk that is not there.
    symlinkSync(
      join(copied.home, 'no-disk/lumen.db'),
      join(copied.data, 'lumen.db')
    );
    const result = aNote(copied.home);
    assert.equal(await copied.run(), null);
    assert.equal(answerIn(result).state, 'failed');
    assert.equal(answerIn(result).records, 0);
  }
);

test(
  'a folder that can not be read opens nothing and counts as no copy',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { run, takeover, asked, orders, folder } = aTakeover(home);
    assert.equal(await run(), null);
    takeover.opened();
    takeover.told();
    const data = join(folder, 'data');
    const before = pictureOf(data);
    const result = aNote(home);
    chmodSync(data, 0o000);
    try {
      assert.equal(await run(), 'unread');
      assert.equal(answerIn(result).state, 'failed');
      assert.equal(answerIn(result).records, 0);
      assert.equal(await takeover.offer(true), false);
      assert.match(asked.at(-1)?.message ?? '', /can’t be read/);
    } finally {
      chmodSync(data, 0o700);
    }
    assert.equal(orders.length, 1);
    assert.deepEqual(pictureOf(data), before);
  }
);

test('a database lost during the copy is asked about', onAMac, async (t) => {
  for (const button of [0, 1]) {
    const home = aHome(t);
    aLumen(home);
    const result = aNote(home);
    const { run, asked, answer, folder } = aTakeover(home, {
      reached(step) {
        if (step !== 'databases') return;
        mkdirSync(join(folder, 'data'));
        writeFileSync(join(folder, 'data/logs.db'), 'x');
        answer.button = button;
      },
    });
    assert.equal(await run(), button === 1 ? null : 'lost');
    assert.deepEqual(
      asked.map(({ buttons }) => buttons[1]),
      ['Copy', 'Begin anew']
    );
    assert.equal(answerIn(result).state, 'failed');
    assert.deepEqual(readdirSync(folder), ['data']);
    assert.deepEqual(readdirSync(join(folder, 'data')), ['logs.db']);
  }
});

test('the days of deleted projects are said when some came along', () => {
  const none = {
    ...{ id: ID, at: NOW, projects: 1, bin: 0, records: 1, chats: 0 },
    ...{ files: 0, recordings: 0, lost: 0, originals: 0, unknown: 0 },
  };
  const says = {
    en: /came along: 2\. They stay here for 30 days from the day of the copy/,
    vi: /sao chép: 2\. .*30 ngày kể từ ngày sao chép.*xóa vĩnh viễn/,
  };
  const aside = { count: 0, place: '' };
  for (const language of ['en', 'vi'] as const) {
    const told = (bin: number) =>
      summary(language, { ...none, bin }, aside).detail ?? '';
    assert.match(told(2), says[language]);
    assert.doesNotMatch(told(0), /30/);
  }
});
