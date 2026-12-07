// Uploads the committed Mac screenshots into one localization's APP_DESKTOP
// set. A complete screenshot with the same bytes is kept; only our own
// unfinished uploads are deleted. Screenshots someone else added are reported,
// never removed.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { resource, toOne } from './mac-listing-writes.mjs';
import { readAll } from './pages.mjs';

const DISPLAY_TYPE = 'APP_DESKTOP';

export function planScreenshots(existing, files) {
  const keep = [];
  const remove = [];
  const foreign = [];
  for (const shot of existing) {
    const { fileName, sourceFileChecksum, assetDeliveryState } =
      shot.attributes ?? {};
    const file = files.find((item) => item.name === fileName);
    const state = assetDeliveryState?.state;
    if (!file) foreign.push(fileName);
    else if (
      sourceFileChecksum === file.checksum &&
      ['COMPLETE', 'UPLOAD_COMPLETE'].includes(state)
    )
      keep.push(file.name);
    else if (['AWAITING_UPLOAD', 'FAILED'].includes(state))
      remove.push(shot.id);
    else foreign.push(fileName);
  }
  const upload = files.filter(
    (file) => !keep.includes(file.name) && !foreign.includes(file.name)
  );
  return { keep, remove, foreign, upload };
}

export async function uploadAsset(operations, bytes, fetcher = fetch) {
  for (const { method, url, offset, length, requestHeaders } of operations) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || !target.hostname.endsWith('.apple.com'))
      throw new Error('Unexpected screenshot upload host');
    // The reservation URL carries its own authorization; no API token here.
    const response = await fetcher(url, {
      method,
      headers: Object.fromEntries(
        (requestHeaders ?? []).map((header) => [header.name, header.value])
      ),
      body: bytes.subarray(offset, offset + length),
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok)
      throw new Error(`Screenshot upload failed (${response.status})`);
  }
}

export async function readScreenshotFiles(root, paths) {
  return Promise.all(
    paths.map(async (path) => {
      const bytes = await readFile(join(root, path));
      return {
        name: basename(path),
        bytes,
        checksum: createHash('md5').update(bytes).digest('hex'),
      };
    })
  );
}

export async function syncScreenshots(apple, localizationId, files, options) {
  const { apply, fetcher } = options;
  let set;
  let existing = [];
  if (localizationId !== 'dry-run') {
    const sets = await readAll(
      apple,
      `/v1/appStoreVersionLocalizations/${localizationId}/appScreenshotSets`
    );
    set = sets.data.find(
      (item) => item.attributes?.screenshotDisplayType === DISPLAY_TYPE
    )?.id;
    if (set)
      existing = (
        await readAll(apple, `/v1/appScreenshotSets/${set}/appScreenshots`)
      ).data;
  }
  const plan = planScreenshots(existing, files);
  if (!set && plan.upload.length)
    set = (
      await apple('/v1/appScreenshotSets', {
        method: 'POST',
        body: JSON.stringify(
          resource('appScreenshotSets', {
            attributes: { screenshotDisplayType: DISPLAY_TYPE },
            relationships: {
              appStoreVersionLocalization: toOne(
                'appStoreVersionLocalizations',
                localizationId
              ),
            },
          })
        ),
      })
    ).data.id;
  for (const id of plan.remove)
    await apple(`/v1/appScreenshots/${id}`, { method: 'DELETE' });
  for (const file of plan.upload) {
    const reserved = await apple('/v1/appScreenshots', {
      method: 'POST',
      body: JSON.stringify(
        resource('appScreenshots', {
          attributes: { fileName: file.name, fileSize: file.bytes.length },
          relationships: {
            appScreenshotSet: toOne('appScreenshotSets', set),
          },
        })
      ),
    });
    if (apply)
      await uploadAsset(
        reserved.data.attributes.uploadOperations,
        file.bytes,
        fetcher
      );
    await apple(`/v1/appScreenshots/${reserved.data.id}`, {
      method: 'PATCH',
      body: JSON.stringify(
        resource('appScreenshots', {
          id: reserved.data.id,
          attributes: { uploaded: true, sourceFileChecksum: file.checksum },
        })
      ),
    });
  }
  return plan;
}
