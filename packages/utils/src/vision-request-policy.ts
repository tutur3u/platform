import type { NextRequest } from 'next/server';

/** One vision board: up to 1,000,000 characters of content, with its escapes. */
export const MAX_VISION_BOARD_REQUEST_BYTES = 3_200_000;

const boardPath =
  /^\/api\/v1\/workspaces\/[^/]+\/vision\/boards\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\/?$/;

export function visionBoardRequestLimit(
  request: Pick<NextRequest, 'method' | 'nextUrl'>
): number | undefined {
  return request.method === 'PUT' && boardPath.test(request.nextUrl.pathname)
    ? MAX_VISION_BOARD_REQUEST_BYTES
    : undefined;
}
