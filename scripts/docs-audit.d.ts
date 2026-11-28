export function docsSafetyErrors(
  source: string,
  relative: string,
  options?: { allowed?: ReadonlySet<string>; allowPath?: string }
): string[];

export function navigationPages(value: unknown): string[];
