export const FORBIDDEN_MARKERS: readonly string[];
export const DEPLOYED_OUTPUT_DIR: string;
export const OUTPUT_DIRS: readonly string[];
export function scanBuildOutput(appDir: string): {
  scripts: number;
  deployedScripts: number;
  hits: { file: string; marker: string }[];
};
export function checkBuildOutput(appDir: string): {
  ok: boolean;
  message: string;
};
