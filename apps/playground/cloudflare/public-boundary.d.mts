export function publicBoundary(
  request: Request,
  env: { PLATFORM_BUILD_COMMIT_HASH?: string }
): Response | null;
export function isPlaygroundDocument(request: Request): boolean;
