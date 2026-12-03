import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CARD_INSET,
  checkCaptionLayout,
  checkCardEdges,
  checkCardLayout,
  checkLayoutReport,
  LAYOUT_REPORT_FILE,
} from './layout-checks.mjs';
import {
  readLayoutReport,
  reportEntry,
  writeLayoutReport,
} from './layout-report.mjs';
import { chromeKind, STATUS_TIME } from './device-chrome.mjs';
import { SCREEN_IDS, SCREENSHOT_TARGETS } from './specs.mjs';
import { FEATURE_HUES, screenshotHtml, screenshotSpec } from './template.mjs';
import { LAYOUTS, screenshotLayout } from './template-layout.mjs';

const PHONE = { frame: 'phone' };
const TABLET = { frame: 'tablet' };

/** A well-placed caption on a 1000x2000 canvas. */
function entry(overrides = {}) {
  return {
    canvas: { width: 1000, height: 2000 },
    caption: { x: 100, y: 200, width: 800, height: 400 },
    card: { x: 60, y: 700, width: 880, height: 1400 },
    headline: { fontSize: 120, lines: 2 },
    sha256: 'aa',
    ...overrides,
  };
}

test('accepts a caption inside the safe area', () => {
  assert.deepEqual(checkCaptionLayout('a.jpg', entry(), PHONE), []);
});

test('flags a caption closer than 5% to any edge', () => {
  const cases = [
    [{ x: 49, y: 200, width: 800, height: 400 }, 'left'],
    [{ x: 100, y: 200, width: 851, height: 400 }, 'right'],
    [{ x: 100, y: 99, width: 800, height: 400 }, 'top'],
    [{ x: 100, y: 1500, width: 800, height: 401 }, 'bottom'],
  ];
  for (const [caption, edge] of cases) {
    const problems = checkCaptionLayout('a.jpg', entry({ caption }), PHONE);
    assert.equal(problems.length, 1, edge);
    assert.match(problems[0], new RegExp(`from the ${edge} edge`));
  }
});

test('flags a headline over two lines', () => {
  const [problem] = checkCaptionLayout(
    'a.jpg',
    entry({ headline: { fontSize: 120, lines: 3 } }),
    PHONE
  );
  assert.match(problem, /runs 3 lines, at most 2/);
});

test('holds phones to 4.2% of the width and large canvases to 2.6%', () => {
  const small = entry({ headline: { fontSize: 41, lines: 2 } });
  assert.match(
    checkCaptionLayout('a.jpg', small, PHONE)[0],
    /needs at least 42 px \(4\.2%/
  );
  assert.deepEqual(checkCaptionLayout('a.jpg', small, TABLET), []);
  const tiny = entry({ headline: { fontSize: 25, lines: 2 } });
  assert.match(
    checkCaptionLayout('a.jpg', tiny, TABLET)[0],
    /needs at least 26 px \(2\.6%/
  );
});

test('rejects an incomplete entry', () => {
  assert.match(
    checkCaptionLayout('a.jpg', { canvas: { width: 1, height: 1 } }, PHONE)[0],
    /incomplete/
  );
  assert.match(checkCaptionLayout('a.jpg', undefined, PHONE)[0], /incomplete/);
});

test('checks the whole report against the screenshots', () => {
  const shots = new Map([
    ['a.jpg', { width: 1000, height: 2000, target: PHONE, sha256: 'aa' }],
    ['b.jpg', { width: 1000, height: 2000, target: PHONE, sha256: 'aa' }],
    ['c.jpg', { width: 1000, height: 2000, target: PHONE, sha256: 'aa' }],
  ]);
  const problems = checkLayoutReport(
    {
      'a.jpg': entry(),
      'c.jpg': entry({
        canvas: { width: 900, height: 2000 },
        caption: { x: 100, y: 200, width: 700, height: 400 },
        card: { x: 60, y: 700, width: 780, height: 1400 },
      }),
      'gone.jpg': entry(),
    },
    shots
  );
  assert.deepEqual(problems, [
    `b.jpg: missing from ${LAYOUT_REPORT_FILE}`,
    `c.jpg: ${LAYOUT_REPORT_FILE} says 900x2000, image is 1000x2000`,
    `gone.jpg: in ${LAYOUT_REPORT_FILE} but not a screenshot`,
  ]);
});

test('flags a report that was measured on a different image', () => {
  const shots = new Map([
    ['a.jpg', { width: 1000, height: 2000, target: PHONE, sha256: 'bb' }],
  ]);
  const problems = checkLayoutReport({ 'a.jpg': entry() }, shots);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /a\.jpg: .*sha256 differs/);
  assert.deepEqual(
    checkLayoutReport(
      { 'a.jpg': entry({ sha256: 'bb' }) },
      new Map([['a.jpg', { ...shots.get('a.jpg') }]])
    ),
    []
  );
});

test('records the card, chip and hash of a measured image', () => {
  const target = { width: 1000, height: 2000, layout: 'stack' };
  const measured = {
    caption: { x: 100, y: 200, width: 800, height: 400 },
    card: { x: 60.04, y: 700, width: 880, height: 1400 },
    chip: { x: 500, y: 900, width: 300, height: 80, fontSize: 30.06 },
    headline: { fontSize: 120, lines: 2 },
  };
  const entryWithChip = reportEntry(target, measured, 'abc');
  assert.equal(entryWithChip.sha256, 'abc');
  assert.deepEqual(entryWithChip.card, {
    x: 60,
    y: 700,
    width: 880,
    height: 1400,
  });
  assert.equal(entryWithChip.chip.fontSize, 30.1);
  assert.equal(
    'chip' in reportEntry(target, { ...measured, chip: null }, 'a'),
    false
  );
});

test('keeps the caption clear of the card', () => {
  assert.deepEqual(checkCardLayout('a.jpg', entry(), PHONE), []);
  const overlapping = entry({
    card: { x: 60, y: 500, width: 880, height: 1400 },
  });
  assert.match(
    checkCardLayout('a.jpg', overlapping, PHONE)[0],
    /caption overlaps the card/
  );
  assert.match(
    checkCardLayout('a.jpg', { ...entry(), card: undefined }, PHONE)[0],
    /no card box/
  );
});

test('keeps the chip inside the card at a readable size', () => {
  const chip = { x: 500, y: 900, width: 300, height: 80, fontSize: 30 };
  assert.deepEqual(checkCardLayout('a.jpg', entry({ chip }), PHONE), []);
  const above = { ...chip, y: 690 };
  assert.match(
    checkCardLayout('a.jpg', entry({ chip: above }), PHONE)[0],
    /chip leaves the card/
  );
  const right = { ...chip, x: 700 };
  assert.match(
    checkCardLayout('a.jpg', entry({ chip: right }), PHONE)[0],
    /chip leaves the card/
  );
  const small = { ...chip, fontSize: 25 };
  assert.match(
    checkCardLayout('a.jpg', entry({ chip: small }), PHONE)[0],
    /chip text is 25 px, needs at least 26 px/
  );
  assert.deepEqual(
    checkCardLayout('a.jpg', entry({ chip: small }), TABLET),
    []
  );
});

test('merges measured entries into layout-report.json', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-report-'));
  try {
    const shots = path.join(root, 'apps/mobile/store/screenshots/ios/x/en');
    fs.mkdirSync(shots, { recursive: true });
    fs.writeFileSync(path.join(shots, '01-a.jpg'), '');
    fs.writeFileSync(path.join(shots, '02-b.jpg'), '');
    const measured = {
      caption: { x: 100.04, y: 200, width: 800, height: 400 },
      card: { x: 60, y: 700, width: 880, height: 1400 },
      headline: { fontSize: 120.3, lines: 2 },
    };
    const target = { width: 1000, height: 2000, layout: 'stack' };
    writeLayoutReport(root, {
      'ios/x/en/01-a.jpg': reportEntry(target, measured),
      'ios/x/en/02-b.jpg': reportEntry(target, measured),
    });
    fs.rmSync(path.join(shots, '02-b.jpg'));
    writeLayoutReport(root, {
      'ios/x/en/01-a.jpg': reportEntry(target, {
        ...measured,
        headline: { fontSize: 100, lines: 1 },
      }),
    });
    const report = readLayoutReport(root);
    assert.deepEqual(Object.keys(report), ['ios/x/en/01-a.jpg']);
    assert.deepEqual(report['ios/x/en/01-a.jpg'].caption, {
      x: 100,
      y: 200,
      width: 800,
      height: 400,
    });
    assert.deepEqual(report['ios/x/en/01-a.jpg'].headline, {
      fontSize: 100,
      lines: 1,
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('every target has a layout slot and its caption starts in the safe area', () => {
  const expected = {
    'ios/iphone-6.9': 'stack',
    'ios/iphone-6.3': 'stack',
    'ios/iphone-6.5': 'stack',
    'ios/iphone-duo-outer': 'stack',
    'ios/iphone-duo-inner': 'side',
    'ios/ipad-13': 'tablet',
    'android/phone': 'stack',
    'android/tablet7': 'stack',
    'android/tablet10': 'tablet',
    'macos/mac': 'window',
    'windows/desktop': 'window',
  };
  for (const target of SCREENSHOT_TARGETS) {
    const id = `${target.store}/${target.device}`;
    assert.equal(target.layout, expected[id], id);
    assert.ok(LAYOUTS.includes(target.layout));
    const spec = screenshotSpec(target);
    const { caption } = spec;
    assert.ok(caption.x >= target.width * 0.05, `${id} left inset`);
    assert.ok(
      caption.x + caption.w <= target.width * 0.95,
      `${id} right inset`
    );
    if (caption.y != null) {
      assert.ok(caption.y >= target.height * 0.05, `${id} top inset`);
    } else {
      assert.ok(caption.centerAt > 0.2 && caption.centerAt < 0.8, id);
    }
    assert.ok(caption.headline >= spec.minHeadline, `${id} headline size`);
    assert.equal(spec.width, target.width);
    assert.equal(spec.height, target.height);
  }
  assert.deepEqual(
    Object.values(expected)
      .filter((v, i, a) => a.indexOf(v) === i)
      .sort(),
    [...LAYOUTS].sort()
  );
});

test('frames phones, tablets and foldables with one status bar and windows without', () => {
  for (const target of SCREENSHOT_TARGETS) {
    const { html } = screenshotHtml({
      target,
      headline: 'Headline',
      feature: 'assistant',
      rawUrl: 'data:image/png;base64,AAAA',
    });
    const id = `${target.store}/${target.device}`;
    assert.match(html, /data-feature="assistant"/);
    assert.equal((html.match(/<h1/g) ?? []).length, 1, id);
    assert.doesNotMatch(html, /class="(?:overline|chip)"/, id);
    const bars = (html.match(/class="statusbar /g) ?? []).length;
    const devices = (html.match(/class="card device /g) ?? []).length;
    if (target.layout === 'window') {
      assert.equal(bars + devices, 0, id);
      assert.match(html, /class="strip/, id);
    } else {
      assert.equal(bars, 1, id);
      assert.equal(devices, 1, id);
      assert.match(html, new RegExp(`>${STATUS_TIME}<`), id);
    }
  }
});

test('gives iPhones the island and Android phones the punch hole', () => {
  const kinds = Object.fromEntries(
    SCREENSHOT_TARGETS.map((t) => [
      `${t.store}/${t.device}`,
      t.layout === 'window' ? null : chromeKind(t.frame, t.store),
    ])
  );
  assert.equal(kinds['ios/iphone-6.9'], 'ios-phone');
  assert.equal(kinds['ios/iphone-duo-outer'], 'ios-phone');
  assert.equal(kinds['android/phone'], 'android-phone');
  assert.equal(kinds['ios/ipad-13'], 'tablet');
  assert.equal(kinds['android/tablet7'], 'tablet');
  assert.equal(kinds['ios/iphone-duo-inner'], 'foldable');
  assert.equal(kinds['macos/mac'], null);
  const island = screenshotHtml({
    target: SCREENSHOT_TARGETS.find((t) => t.device === 'iphone-6.9'),
    headline: 'H',
    rawUrl: 'data:c',
  }).html;
  assert.match(island, /class="cutout island"/);
  const dot = screenshotHtml({
    target: SCREENSHOT_TARGETS.find((t) => t.device === 'phone'),
    headline: 'H',
    rawUrl: 'data:c',
  }).html;
  assert.match(dot, /class="cutout dot"/);
});

test('the status bar continues the capture and keeps its ink readable', () => {
  const target = SCREENSHOT_TARGETS.find((t) => t.device === 'iphone-6.9');
  const light = screenshotHtml({
    target,
    headline: 'H',
    rawUrl: 'data:c',
    statusRgb: [255, 251, 250],
  }).html;
  assert.match(light, /background:#fffbfa;color:#26212b/);
  const dark = screenshotHtml({
    target,
    headline: 'H',
    rawUrl: 'data:c',
    statusRgb: [24, 21, 28],
  }).html;
  assert.match(dark, /background:#18151c;color:#f6eff4/);
});

test('every screen has its own Sorbet hue', () => {
  const hues = SCREEN_IDS.map((id) => FEATURE_HUES[id]);
  assert.ok(hues.every(Boolean));
  assert.equal(new Set(hues).size, hues.length);
});

/** Mac and Windows entries as compose.mjs measured the 103%-wide window. */
const CLIPPED_WINDOWS = [
  {
    canvas: { width: 2880, height: 1800 },
    layout: 'window',
    card: { x: 1036.8, y: 630.1, width: 1929.6, height: 1271.6 },
  },
  {
    canvas: { width: 1920, height: 1080 },
    layout: 'window',
    card: { x: 691.2, y: 374, width: 1286.4, height: 767.3 },
  },
];

test('flags a window card that runs off the right or bottom edge', () => {
  for (const clipped of CLIPPED_WINDOWS) {
    const problems = checkCardEdges('mac.jpg', clipped);
    assert.equal(problems.length, 2, JSON.stringify(problems));
    assert.match(problems[0], /runs \d+ px past the right edge/);
    assert.match(problems[1], /runs \d+ px past the bottom edge/);
    assert.ok(checkCardLayout('mac.jpg', clipped, TABLET).length >= 2);
  }
});

test('accepts a window card wholly on the canvas', () => {
  const placed = {
    canvas: { width: 2880, height: 1800 },
    layout: 'window',
    card: { x: 1036.8, y: 340, width: 1699.2, height: 1120 },
  };
  assert.deepEqual(checkCardEdges('mac.jpg', placed), []);
});

test('lets a device frame bleed off the bottom but not the sides', () => {
  const bleeding = entry({
    layout: 'tablet',
    card: { x: 60, y: 700, width: 880, height: 1600 },
  });
  assert.deepEqual(checkCardEdges('ipad.jpg', bleeding), []);
  const [problem] = checkCardEdges(
    'ipad.jpg',
    entry({
      layout: 'tablet',
      card: { x: 60, y: 700, width: 950, height: 1300 },
    })
  );
  assert.match(problem, /runs 10 px past the right edge/);
});

test('every layout keeps its card inside the side insets', () => {
  for (const target of SCREENSHOT_TARGETS) {
    const { card } = screenshotLayout(target);
    const inset = CARD_INSET * target.width;
    const label = `${target.store}/${target.device}`;
    assert.ok(card.x + 0.5 >= inset, `${label} left`);
    assert.ok(card.x + card.w <= target.width - inset + 0.5, `${label} right`);
    if (target.layout === 'window') assert.equal(card.bleed, 0, label);
  }
});
