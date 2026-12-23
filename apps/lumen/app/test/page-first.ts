import { parseHTML } from 'linkedom';

/**
 * Runs before the first test file. These libraries look once, when they are loaded, whether there is a page. All files of
 * a run share them, so one file that draws without a page would leave menus, dialogs and lists that never open to every
 * file after it. In the app there always is a page.
 */
const { window } = parseHTML('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
await Promise.all([import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('@tuturuuu/ui/dialog')]);
Reflect.deleteProperty(globalThis, 'window');
Reflect.deleteProperty(globalThis, 'document');
