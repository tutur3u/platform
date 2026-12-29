/**
 * Exports every app icon from its source:
 *
 *   node export.mjs OUT [--only id,id]
 *
 * writes OUT/master/ID.png without a sign, OUT/marked/{nightly,canary}/ID.png
 * and OUT/names.json. OUT/app has the sets as assets/app-icons holds them:
 * {plain,nightly,canary}/ID.png with 512 px and small/ID.png with 160 px.
 * Chrome draws them; CHROME names another program.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { crc32, deflate, inflateSync } from 'node:zlib';
import { ICONS } from './source/all-icons.mjs';
import { CANVAS, drawIcon, SIGNS } from './source/family.mjs';

const [out, flag, only] = process.argv.slice(2);
if (!out || (flag && (flag !== '--only' || !only)))
  throw new Error('Use: node export.mjs OUT [--only id,id]');
const wanted = only?.split(',');
const unknown = wanted?.filter((id) => !ICONS.some((icon) => icon.id === id));
if (unknown?.length) throw new Error(`No such icon: ${unknown.join(', ')}`);

const chrome =
  process.env.CHROME ??
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : 'google-chrome');
const AT_ONCE = 6;
const SIZES = [CANVAS, 512, 160];
const run = promisify(execFile);
const pack = promisify(deflate);
const work = mkdtempSync(join(tmpdir(), 'app-icons-'));

/** Packs the pixels of a PNG again. Chrome's own files are almost twice as large. */
async function smaller(png) {
  const data = [];
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12)
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
      data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  const chunk = (kind, body) => {
    const named = Buffer.concat([Buffer.from(kind, 'latin1'), body]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(body.length);
    check.writeUInt32BE(crc32(named));
    return Buffer.concat([length, named, check]);
  };
  return Buffer.concat([
    png.subarray(0, 8),
    chunk('IHDR', png.subarray(16, 29)),
    chunk('sRGB', Buffer.from([0])),
    chunk('IDAT', await pack(inflateSync(Buffer.concat(data)), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Draws one SVG on transparent canvases and returns a PNG for each size. */
async function toPngs(svg, lane) {
  const page = join(work, `icon-${lane}.html`);
  const source = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  writeFileSync(
    page,
    `<!doctype html><pre></pre><img src="${source}" style="display:none"><script>addEventListener('load',()=>{document.querySelector('pre').textContent=${JSON.stringify(SIZES)}.map(z=>{const c=document.createElement('canvas');c.width=c.height=z;c.getContext('2d').drawImage(document.images[0],0,0,z,z);return c.toDataURL('image/png').slice(22)}).join()})</script>`
  );
  const { stdout } = await run(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      '--force-color-profile=srgb',
      `--user-data-dir=${join(work, `profile-${lane}`)}`,
      '--virtual-time-budget=5000',
      '--dump-dom',
      pathToFileURL(page).href,
    ],
    { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }
  );
  const pictures = /<pre>([^<]+)<\/pre>/.exec(stdout)?.[1];
  if (!pictures) throw new Error('Chrome drew nothing');
  return Promise.all(
    pictures
      .split(',')
      .map((picture) => smaller(Buffer.from(picture, 'base64')))
  );
}

try {
  const sets = [
    ['master'],
    ...Object.keys(SIGNS).map((sign) => [`marked/${sign}`, sign]),
  ];
  const chosen = ICONS.filter(({ id }) => !wanted || wanted.includes(id));
  for (const [folder, sign] of sets)
    for (const place of [folder, `app/${sign ?? 'plain'}/small`])
      mkdirSync(resolve(out, place), { recursive: true });
  const jobs = sets.flatMap(([folder, sign]) =>
    chosen.map((icon) => ({ folder, sign, icon }))
  );
  await Promise.all(
    Array.from({ length: AT_ONCE }, async (_, lane) => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const pictures = await toPngs(
          drawIcon(job.icon, { sign: job.sign }),
          lane
        );
        const app = `app/${job.sign ?? 'plain'}`;
        for (const [i, folder] of [job.folder, app, `${app}/small`].entries())
          writeFileSync(
            resolve(out, folder, `${job.icon.id}.png`),
            pictures[i]
          );
      }
    })
  );
  const names = ICONS.map(({ id, en, vi }) => ({ id, en, vi }));
  writeFileSync(
    resolve(out, 'names.json'),
    `${JSON.stringify(names, null, 2)}\n`
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
