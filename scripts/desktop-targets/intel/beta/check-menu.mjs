import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LUMEN_ITEM, NEWER } from '../../../desktop-stable/made-up.mjs';
import { checkMenu } from './menu.mjs';

// The signed journey sets a private umask. Keep it out of dependency installation.
const app = process.argv[2];
checkMenu(
  (file) => readFileSync(join(app, file), 'utf8'),
  LUMEN_ITEM,
  NEWER.field
);
