import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copySource, makeStable } from '../../../desktop-stable/make.mjs';
import { assertSource } from '../../../desktop-stable/source-pin.mjs';
import {
  assertOff,
  assertSafeguards,
} from '../../../desktop-stable/safeguards.mjs';
import { stampNews } from '../../../desktop-stable/news.mjs';

const source = '01f67b744e4dcb198e8fdcba5f8e54cc2fa4988b';
const root = process.argv[2];
assertSource(root, source);
const folder = copySource(root, join(process.env.RUNNER_TEMP, 'beta'));
await makeStable({ folder, source, version: '1.1.0' });
const app = join(folder, 'apps/desktop/app');
function replace(name, before, after) {
  const path = join(app, name);
  const text = readFileSync(path, 'utf8');
  assert.equal(text.split(before).length, 2, name);
  writeFileSync(
    path,
    text.replace(before, () => after)
  );
}

// No network refresh, channel switch, private driver or Squirrel backend.
replace(
  'src/main/updates/start.ts',
  `  host.privateUpdates(host.isPlain, privateHost);
  const channels = createChannelDriver();
  const notify = control.channels(channels);
  const refresh = () => void channels.refresh().then(notify);
  refresh();
  setInterval(refresh, UPDATE_INTERVAL_MS);
  startPublic(host, control);`,
  `  ownItems = () => [{
    label: appLanguage() === 'vi'
      ? 'Beta cho Mac Intel · Tải bản mới tại tuturuuu.com/download'
      : 'Intel Beta · Get new versions at tuturuuu.com/download',
    enabled: false,
  }];`
);
replace(
  'src/main/config.ts',
  '`${UPDATE_RELEASES_URL}native/releases.json`;',
  'null;'
);
const messages = 'src/main/this-mac/message-text.ts';
replace(
  messages,
  'macOS did not give Tuturuuu the key to your planner. It is still here and unchanged, but nothing can be opened or saved now.',
  'Tuturuuu can’t access your planner key in macOS Keychain. Your planner stays closed. Nothing is saved without encryption.'
);
replace(
  messages,
  'macOS chưa cho Tuturuuu dùng khóa để mở sổ kế hoạch của bạn. Sổ vẫn còn nguyên, nhưng hiện không thể mở hoặc lưu gì.',
  'Tuturuuu không lấy được khóa của sổ kế hoạch từ Chuỗi khóa macOS. Sổ vẫn đóng. Tuturuuu không lưu dữ liệu khi chưa mã hóa.'
);
assertOff(folder);
assertSafeguards(folder);
stampNews(folder);
const path = join(app, 'packaging/engine.json');
const manifest = JSON.parse(readFileSync(path, 'utf8'));
assert.equal(manifest.version, '0.0.0');
manifest.sha256 = {};
writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
replace('src/shared/build.ts', '"engine": "0.7.0"', '"engine": "0.7.3"');
