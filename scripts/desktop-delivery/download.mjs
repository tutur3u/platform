// Usage: download.mjs NEW_FOLDER
// Downloads the public disk image and zip, from the address of the version and
// from `latest` where there is one, and lays them out as a release folder. The sizes come from the
// page and the sums from whoever allowed the release.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHANNELS, checkLists, expectedFrom, get } from './lists.mjs';
import { receipt, writeReceipt } from './receipt.mjs';

/** Writes the file only as far as it can be the expected one. */
export async function download(url, { size, sha256 }, path, send = fetch) {
  const response = await send(url, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(600_000),
  });
  assert.equal(response.status, 200, `${url} answers ${response.status}`);
  const sum = createHash('sha256');
  const file = await open(path, 'w');
  let bytes = 0;
  try {
    for await (const chunk of response.body) {
      bytes += chunk.length;
      assert.ok(bytes <= size, `${url} is longer than the page says`);
      sum.update(chunk);
      await file.writeFile(chunk);
    }
  } finally {
    await file.close();
  }
  assert.equal(bytes, size, `${url} is shorter than the page says`);
  assert.equal(sum.digest('hex'), sha256, `${url} is another file`);
}

export async function fetchRelease(expected, folder, send = fetch) {
  const { root, feed, files, newest } = CHANNELS[expected.channel];
  const found = await checkLists(expected, send);
  await mkdir(folder);
  for (const [kind, name] of Object.entries(files))
    for (const at of newest ? [expected.version, 'latest'] : [expected.version])
      await download(
        `${root}${at}/${name}`,
        found.files[kind],
        join(folder, name),
        send
      );
  // The tools that open a release expect its list and its sums beside it.
  const { bytes } = await get(root + feed, send);
  await writeFile(join(folder, 'releases.json'), bytes);
  const sums = {
    [files.image]: found.files.image.sha256,
    [files.zip]: found.files.zip.sha256,
    'releases.json': createHash('sha256').update(bytes).digest('hex'),
  };
  const rows = Object.keys(sums).sort();
  await writeFile(
    join(folder, 'SHA256SUMS'),
    rows.map((name) => `${sums[name]}  ${name}\n`).join('')
  );
  return found;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const folder = process.argv[2];
  assert.ok(folder, 'A new folder is required');
  const expected = await expectedFrom(process.env);
  const found = await fetchRelease(expected, resolve(folder));
  await writeReceipt(
    `${resolve(folder)}-receipt.json`,
    receipt(
      'download',
      expected,
      { ...found, download: true, feed: true },
      process.env
    )
  );
  console.log('PASS the website gives exactly the files that were allowed');
}
