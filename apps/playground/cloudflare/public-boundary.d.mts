export function setDefaultBuiltAt(value: string | null | undefined): void;
export function publicBoundary(
  request: Request,
  env: {
    PLATFORM_BUILD_COMMIT_HASH?: string;
    PLATFORM_BUILD_BUILT_AT?: string;
  },
  metadata?: { builtAt?: string }
): Response | null;
export function isPlaygroundDocument(request: Request): boolean;
