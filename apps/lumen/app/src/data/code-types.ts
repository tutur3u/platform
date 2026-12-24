/** Languages by the end of a file's name. Used in the browser too, so nothing here opens a file. */
const ENDS: Record<string, string> = {
  TypeScript: 'ts tsx mts cts', JavaScript: 'js jsx mjs cjs', Python: 'py pyi pyw', Ruby: 'rb rake gemspec', PHP: 'php', Java: 'java', Kotlin: 'kt kts', Scala: 'scala sc', Groovy: 'groovy gradle',
  Swift: 'swift', 'Objective-C': 'm mm', C: 'c h', 'C++': 'cc cpp cxx hh hpp hxx ino', 'C#': 'cs', 'F#': 'fs fsx fsi', 'Visual Basic': 'vb vbs bas', Go: 'go', Rust: 'rs', Dart: 'dart', Lua: 'lua', Perl: 'pl pm',
  R: 'r', Julia: 'jl', Haskell: 'hs', Elm: 'elm', Elixir: 'ex exs', Erlang: 'erl', Clojure: 'clj cljs cljc edn', Lisp: 'lisp el scm rkt', OCaml: 'ml mli', Zig: 'zig', Nim: 'nim', Solidity: 'sol', Fortran: 'f90 f95 for', Pascal: 'pas', Assembly: 'asm',
  SQL: 'sql', Shell: 'sh bash zsh fish', PowerShell: 'ps1 psm1', Batch: 'bat cmd', AppleScript: 'applescript', GDScript: 'gd', Shader: 'glsl vert frag hlsl wgsl metal',
  CSS: 'css scss sass less', Vue: 'vue', Svelte: 'svelte', Astro: 'astro', GraphQL: 'graphql gql', 'Protocol Buffers': 'proto', Terraform: 'tf', Nix: 'nix', CMake: 'cmake', TOML: 'toml',
};
const NAMES: Record<string, string> = { dockerfile: 'Dockerfile', makefile: 'Make', gnumakefile: 'Make', justfile: 'Just', rakefile: 'Ruby', gemfile: 'Ruby', podfile: 'Ruby', jenkinsfile: 'Groovy' };
export const CODE_ENDS = [...Object.values(ENDS).flatMap((ends) => ends.split(' ')), 'ipynb'];
const LANGUAGE = new Map(Object.entries(ENDS).flatMap(([language, ends]) => ends.split(' ').map((end) => [end, language] as const)));

export const NOTEBOOK = 'application/x-ipynb+json';
const CODE = 'text/x-code; language=';
/** Made by a program from other files, and written for no person. */
const MADE = /\.min\.(?:c|m)?(?:js|css)$/i;

/** The type of a file with code in it, by its name. It says the language too. */
export function codeMime(path: string): string | undefined {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).toLowerCase();
  if (MADE.test(name)) return undefined;
  const end = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  if (end === 'ipynb') return NOTEBOOK;
  const language = (Object.hasOwn(NAMES, name) ? NAMES[name] : undefined) ?? LANGUAGE.get(end);
  return language && CODE + language;
}
/** Whether a file is read as code, and counts as such in a folder. */
export const isCode = (path: string) => codeMime(path) !== undefined;
/** The same for a type that is known already. */
export const isCodeMime = (mime: string) => mime === NOTEBOOK || mime.startsWith(CODE);
export const languageOf = (mime: string) => mime.startsWith(CODE) ? mime.slice(CODE.length) : undefined;
