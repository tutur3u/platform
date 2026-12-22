// The `ttr` CLI ships in the `tuturuuu` npm package.
const CLI_PACKAGE = 'tuturuuu';
export const CLI_INSTALL_COMMANDS = {
  bun: `bun add -g ${CLI_PACKAGE}`,
  npm: `npm install -g ${CLI_PACKAGE}`,
} as const;
