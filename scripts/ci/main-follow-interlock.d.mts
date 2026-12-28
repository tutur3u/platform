export function interlock(
  env: Record<string, string>,
  read: (path: string) => unknown
): void;
