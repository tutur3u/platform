import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  addLumenReleases,
  isDesktopStatus,
  lumenReleases,
  newsPoints,
  RELEASES_URL,
  STATUS_URL,
  updateReleaseLists,
} from './update-release-lists.mjs';

const status = JSON.parse(
  readFileSync(
    new URL(
      '../../apps/web/src/data/desktop-release-status.json',
      import.meta.url
    ),
    'utf8'
  )
);
const notes = (
  version,
  extra = ''
) => `Lumen for Mac. Get it from https://example.invalid

**New in ${version}**
- Point ${version}.
${extra}
**Coming from an older version?** Read this first.
- An upgrade step.

**Good to know**
- A remark.

---

**Mới trong ${version}**
- Điểm ${version}.

**Nên biết**
- Một ghi chú.`;
const lumen = (version, day, patch = {}) => ({
  tag_name: `lumen-v${version}`,
  draft: false,
  prerelease: false,
  published_at: `2026-12-${day}T00:00:00Z`,
  body: notes(version),
  ...patch,
});

const committed = () => ({
  'desktop-release-status.json': { build: 1 },
  'product-releases.json': {
    desktop: { version: '0.0.1', publishedAt: '2026-12-01T00:00:00Z' },
    lumen: [{ version: '0.0.1', publishedAt: '2026-12-01T00:00:00Z' }],
  },
});
async function update(answers, files = committed(), withLumen = true) {
  const updated = await updateReleaseLists({
    withLumen,
    fetchImpl: async (url, { headers }) => {
      assert.ok(headers['User-Agent']);
      const answer = answers[url];
      if (answer instanceof Error) throw answer;
      return answer === undefined
        ? new Response(null, { status: 403 })
        : Response.json(answer);
    },
    read: (name) => structuredClone(files[name]),
    write: (name, value) => {
      files[name] = value;
    },
  });
  return { updated, files };
}

test('lists only the news of a release, in both languages', () => {
  assert.deepEqual(newsPoints(notes('1.2.0'), 'en'), ['Point 1.2.0.']);
  assert.deepEqual(newsPoints(notes('1.2.0'), 'vi'), ['Điểm 1.2.0.']);
  assert.deepEqual(newsPoints(null, 'en'), []);
});

test('keeps a point that names something in bold', () => {
  const body = notes('1.2.0', '- Choose **This Mac** for a project.');
  assert.deepEqual(newsPoints(body, 'en'), [
    'Point 1.2.0.',
    'Choose “This Mac” for a project.',
  ]);
});

test('reads what is new since an earlier version', () => {
  const body = [
    '**New since 1.0.0**',
    '- A point.',
    '**Also new since 0.9.0** (not published)',
    '- An older point.',
    '**Mới từ sau 1.0.0**',
    '- Một điểm.',
    '**Cũng mới kể từ 0.9.0** (không phát hành)',
    '- Một điểm cũ.',
  ].join('\n');
  assert.deepEqual(newsPoints(body, 'en'), ['A point.']);
  assert.deepEqual(newsPoints(body, 'vi'), ['Một điểm.']);
});

test('leaves out points with links, code, issue numbers or commits', () => {
  const technical = [
    '- See https://example.invalid/x',
    '- Use `flag`',
    '- Fixes #123',
    '- From 2973086f89',
    '- **scope:** commit title',
  ].join('\n');
  assert.deepEqual(newsPoints(notes('1.2.0', technical), 'en'), [
    'Point 1.2.0.',
  ]);
});

test('lists published Lumen releases once, newest first', () => {
  const repeated = `${notes('1.1.0')}\n**New in 1.0.0**\n- Point 1.0.0.`;
  const releases = lumenReleases([
    lumen('1.1.0', 12, { body: repeated }),
    lumen('1.0.0', 11),
    lumen('1.2.0', 13, { draft: true }),
    lumen('1.3.0', 14, { prerelease: true }),
    lumen('1.4.0', 15, { body: '**New in 1.4.0**\n- English only.' }),
    lumen('1.5.0', 16, { tag_name: 'lumen-latest' }),
    lumen('1.6.0', 17, { tag_name: 'platform-v0.73.0' }),
  ]);
  assert.deepEqual(
    releases.map(({ version, notes: { en } }) => [version, en]),
    [
      ['1.1.0', ['Point 1.1.0.']],
      ['1.0.0', ['Point 1.0.0.']],
    ]
  );
});

test('refreshes both lists', async () => {
  const { updated, files } = await update({
    [STATUS_URL]: status,
    [RELEASES_URL]: [lumen('1.0.0', 11)],
  });
  assert.deepEqual(updated, ['desktop', 'Lumen']);
  assert.deepEqual(files['desktop-release-status.json'], status);
  assert.equal(files['product-releases.json'].desktop.version, status.version);
  assert.equal(files['product-releases.json'].lumen[0].version, '1.0.0');
});

test('adds newer Lumen releases and keeps the listed ones as they are', async () => {
  const files = committed();
  const listed = [
    {
      version: '1.1.0',
      publishedAt: '2026-12-12T00:00:00Z',
      notes: { en: ['Reworded.', 'Added.'], vi: ['Viết lại.', 'Thêm.'] },
    },
  ];
  files['product-releases.json'].lumen = structuredClone(listed);
  const catalog = [lumen('1.2.0', 13), lumen('1.1.0', 12), lumen('1.0.0', 11)];
  const { updated } = await update({ [RELEASES_URL]: catalog }, files);
  assert.deepEqual(updated, ['Lumen']);
  const [added, ...rest] = files['product-releases.json'].lumen;
  assert.equal(added.version, '1.2.0');
  assert.deepEqual(added.notes.en, ['Point 1.2.0.']);
  assert.deepEqual(rest, listed);

  const again = structuredClone(files);
  const second = await update({ [RELEASES_URL]: catalog }, files);
  assert.deepEqual(second.updated, []);
  assert.deepEqual(files, again);
});

test('lists a Lumen release once and names those it does not add', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const entry = (version, day) => ({
    version,
    publishedAt: `2026-12-${day}T00:00:00Z`,
    notes: { en: ['Reviewed.'], vi: ['Đã duyệt.'] },
  });
  const listed = [entry('1.2.0', 13), entry('1.1.0', 12)];
  const catalog = [
    lumen('1.4.0', 16),
    lumen('1.3.0', 15, { body: '**New in 1.3.0**\n- English only.' }),
    // Published again after it was listed.
    lumen('1.1.0', 14),
    lumen('1.2.0', 13),
    lumen('1.0.0', 11),
  ];
  const [added, ...rest] = addLumenReleases(listed, catalog);
  assert.equal(added.version, '1.4.0');
  assert.deepEqual(rest, listed);
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: [message] }) => message),
    [
      'Not added: Lumen 1.0.0, it is older than the newest listed release',
      'Not added: Lumen 1.3.0, its notes lack points in English or Vietnamese',
    ]
  );
});

test('keeps the committed lists when a source fails or is empty', async () => {
  for (const answers of [
    {},
    { [STATUS_URL]: new Error('timeout'), [RELEASES_URL]: new Error('no') },
    { [STATUS_URL]: {}, [RELEASES_URL]: [] },
    { [STATUS_URL]: { ...status, desktopReleases: null }, [RELEASES_URL]: {} },
  ]) {
    const { updated, files } = await update(answers);
    assert.deepEqual(updated, []);
    assert.deepEqual(files, committed());
  }
});

test('refreshes one list when only the other source fails', async () => {
  const { updated, files } = await update({ [STATUS_URL]: status });
  assert.deepEqual(updated, ['desktop']);
  assert.deepEqual(
    files['product-releases.json'].lumen,
    committed()['product-releases.json'].lumen
  );
});

test('never goes back to an older desktop build', async () => {
  const files = committed();
  files['desktop-release-status.json'].build = status.build + 1;
  const { updated } = await update({ [STATUS_URL]: status }, files);
  assert.deepEqual(updated, []);
});

// Not the committed copy, which may lack a package that was withdrawn.
const exampleRelease = (tag, names) => ({
  tag_name: tag,
  draft: false,
  prerelease: true,
  html_url: `https://github.com/tutur3u/platform/releases/tag/${tag}`,
  body: '',
  assets: names.map((name) => ({
    name,
    state: 'uploaded',
    browser_download_url: `https://github.com/tutur3u/platform/releases/download/${tag}/${name}`,
    size: 1,
    digest: `sha256:${'a'.repeat(64)}`,
  })),
});
const example = {
  schema: 1,
  platform: 'desktop',
  channel: 'beta',
  store: 'github-release',
  version: '1.0.0',
  build: 9,
  publishedAt: '2026-12-01T00:00:00Z',
  desktopRelease: exampleRelease('desktop-v1.0.0-9', [
    'Tuturuuu-macos-universal.dmg',
  ]),
  desktopReleases: [
    exampleRelease('desktop-v1.0.0-8', [
      'Tuturuuu-windows-x64-setup.exe',
      'Tuturuuu-linux-x64.deb',
    ]),
  ],
};

test('keeps the committed copy when a Windows or Linux package is gone', async () => {
  const without = (extension) => {
    const next = structuredClone(example);
    const keep = ({ name }) => !name.endsWith(extension);
    const releases = [next.desktopRelease, ...next.desktopReleases];
    for (const release of releases)
      release.assets = release.assets.filter(keep);
    // The current release keeps a package, so the status itself stays valid.
    next.desktopReleases = next.desktopReleases.filter(
      ({ assets }) => assets.length
    );
    return next;
  };
  for (const extension of ['.exe', '.deb']) {
    const files = committed();
    files['desktop-release-status.json'] = structuredClone(example);
    const next = without(extension);
    assert.ok(isDesktopStatus(next));
    const { updated } = await update({ [STATUS_URL]: next }, files);
    assert.deepEqual(updated, []);
    assert.deepEqual(files['desktop-release-status.json'], example);
  }
});

test('changes the Lumen notes only when asked to', async () => {
  const { updated, files } = await update(
    { [STATUS_URL]: status, [RELEASES_URL]: [lumen('1.0.0', 11)] },
    committed(),
    false
  );
  assert.deepEqual(updated, ['desktop']);
  assert.deepEqual(
    files['product-releases.json'].lumen,
    committed()['product-releases.json'].lumen
  );
});
