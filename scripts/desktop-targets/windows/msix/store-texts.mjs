// Usage: store-texts.mjs APP. The Store updates this app, so its texts say that
// instead of naming the download page. Runs after stage.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { changeOnce } from '../../../desktop-stable/make.mjs';

const file = 'pages/src/ui/app/texts/frame.ts';
const path = join(process.argv[2], file);
let text = readFileSync(path, 'utf8');
for (const change of [
  [
    'Get new versions at tuturuuu.com/download.',
    'Microsoft Store updates this app.',
  ],
  [
    'Tải phiên bản mới tại tuturuuu.com/download.',
    'Microsoft Store cập nhật ứng dụng này.',
  ],
])
  text = changeOnce(text, change, file);
writeFileSync(path, text);
