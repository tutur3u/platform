/** What Lumen passes over in a folder by its name alone, wherever it reads one: on this computer, or in a browser. */
const SKIPPED_FOLDERS = new Set(['node_modules', '__pycache__', '__macosx', 'venv', 'target', 'dist', 'build', 'vendor', 'library', 'appdata']);

/** More files with code than somebody keeps by hand. However many there are, they wait until the person asks for them. */
export const CODE_MOST = 200;

export const skippedFolder = (name: string) => name.startsWith('.') || SKIPPED_FOLDERS.has(name.toLowerCase());

/** Folders with code that others wrote, or that programs made. A document in them is still read. */
const MADE = new Set(['bower_components', 'site-packages', 'pods', 'deriveddata']);
/** Names a person may give a folder too. Beside the files of a project they are what its programs made. */
const OUTPUT = new Set(['out', 'bin', 'obj', 'coverage', 'env', 'release', 'debug', 'deps', '_build']);
const PROJECT = /^(?:package\.json|tsconfig\.json|cargo\.toml|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|cmakelists\.txt|makefile|pyproject\.toml|requirements\.txt|setup\.py|composer\.json|gemfile|podfile|mix\.exs|pubspec\.yaml|.+\.(?:csproj|fsproj|vbproj|sln|xcodeproj))$/i;
export const isProject = (names: readonly string[]) => names.some((name) => PROJECT.test(name));
/** Whether the code in a folder is nobody's own. `project`: it lies beside the files of a project. */
export const madeFolder = (name: string, project: boolean) => MADE.has(name.toLowerCase()) || (project && (OUTPUT.has(name.toLowerCase()) || /^cmake-build-/i.test(name)));

export const hiddenFile = (name: string) => name.startsWith('.') || name.startsWith('~$');
