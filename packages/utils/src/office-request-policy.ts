import type { NextRequest } from 'next/server';

export const MAX_OFFICE_CONTENT_BYTES = 5 * 1024 * 1024;
export const MAX_OFFICE_CONTENT_REQUEST_BYTES =
  MAX_OFFICE_CONTENT_BYTES + 16 * 1024;

const itemsPath = /^\/api\/v1\/workspaces\/[^/]+\/office\/items\/?$/;
const contentPath =
  /^\/api\/v1\/workspaces\/[^/]+\/office\/items\/[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}\/content\/?$/;

export function officeContentRequestLimit(
  request: Pick<NextRequest, 'method' | 'nextUrl'>
): number | undefined {
  const { pathname } = request.nextUrl;
  if (
    (request.method === 'POST' && itemsPath.test(pathname)) ||
    (request.method === 'PUT' && contentPath.test(pathname))
  ) {
    return MAX_OFFICE_CONTENT_REQUEST_BYTES;
  }
}
