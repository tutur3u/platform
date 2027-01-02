import { execFileSync } from 'node:child_process';
import { record } from './record.mjs';
import { adaptService } from '../../beta/service.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copySource, makeStable } from '../../../desktop-stable/make.mjs';
import { assertSource } from '../../../desktop-stable/source-pin.mjs';
import {
  assertOff,
  assertSafeguards,
} from '../../../desktop-stable/safeguards.mjs';

import { applyFixes } from '../../../desktop-stable/fixes.mjs';
import { approvedInputs, checkedInputs, source, version } from './approval.mjs';

function requireSharedMask() {
  assert.equal(
    process.umask() & 0o055,
    0,
    'Private build mask prevents shared installation'
  );
}
requireSharedMask();
if (process.env.INTEL_CHECKS) checkedInputs();
else approvedInputs();
const root = process.argv[2];
assertSource(root, source);
const folder = copySource(root, join(process.env.RUNNER_TEMP, 'beta'));
await applyFixes(folder);
await makeStable({ folder, source, version });
const app = join(folder, 'apps/desktop/app');
execFileSync(
  process.execPath,
  [join(import.meta.dirname, 'check-menu.mjs'), app],
  { stdio: 'inherit' }
);
// Verify the complete prepared source before applying the service adapter.
for (const cwd of [app, join(app, 'pages')]) {
  requireSharedMask();
  execFileSync('bun', ['install', '--frozen-lockfile', '--ignore-scripts'], {
    cwd,
    stdio: 'inherit',
  });
}
// The checks of a pull request have no time for the app's own tests.
if (!process.env.INTEL_CHECKS)
  for (const cwd of [join(app, 'pages'), app]) {
    execFileSync('bun', ['run', 'verify'], { cwd, stdio: 'inherit' });
  }
record(app);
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
adaptService((file, ...changes) => {
  for (const [before, after] of changes) replace(file, before, after);
});
writeFileSync(
  join(app, 'src/main/lumen/desktop-service.ts'),
  readFileSync(new URL('../../beta/desktop-service.ts.txt', import.meta.url)),
  { flag: 'wx' }
);
replace(
  'src/page/text.ts',
  'macOS refused the key that protects your entries.',
  'Tuturuuu couldn’t access macOS Keychain. Nothing was saved.'
);
replace(
  'src/page/text.ts',
  'macOS từ chối khóa bảo vệ dữ liệu của bạn.',
  'Tuturuuu không truy cập được Chuỗi khóa macOS. Chưa có dữ liệu nào được lưu.'
);
