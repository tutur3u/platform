import { lstatSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

// auditBundle has already rejected external links. Their internal targets are
// checked at their actual paths, without following framework link cycles.
export function assertSharedAccess(app) {
  function visit(path) {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return;
    const folder = stat.isDirectory();
    const program =
      (stat.mode & 0o111) !== 0 ||
      path.includes('/Contents/MacOS/') ||
      path.endsWith('/Resources/lumen/lumen') ||
      path.endsWith('/chrome_crashpad_handler') ||
      path.endsWith('/ShipIt');
    const required = folder || program ? 0o555 : 0o444;
    if ((stat.mode & required) !== required)
      throw new Error(
        'Insufficient app permissions (' +
          (stat.mode & 0o777).toString(8) +
          ') on ' +
          (relative(app, path) || 'app root')
      );
    if (folder) for (const entry of readdirSync(path)) visit(join(path, entry));
  }
  visit(app);
}
