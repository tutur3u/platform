/** What Lumen passes over in a folder by its name alone, wherever it reads one: on this computer, or in a browser. */
const SKIPPED_FOLDERS = new Set(['node_modules', '__pycache__', '__macosx', 'venv', 'target', 'dist', 'build', 'vendor', 'library', 'appdata']);

export const skippedFolder = (name: string) => name.startsWith('.') || SKIPPED_FOLDERS.has(name.toLowerCase());
export const hiddenFile = (name: string) => name.startsWith('.') || name.startsWith('~$');
