import { getTranslations } from 'next-intl/server';

const statuses = {
  unauthorized: 401,
  forbidden: 403,
  kind_disabled: 403,
  not_found: 404,
  invalid_request: 400,
  payload_too_large: 413,
  invalid_folder: 422,
  folder_not_empty: 409,
  invalid_kind: 422,
  invalid_member: 422,
  invalid_share_link: 422,
  too_many_requests: 429,
  request_failed: 500,
} as const;

export class OfficeHttpError extends Error {
  constructor(readonly code: keyof typeof statuses) {
    super(code);
  }
}

export function notFound(): never {
  throw new OfficeHttpError('not_found');
}

export const officeCacheControl = { 'Cache-Control': 'private, no-store' };

export function officeJson(data: unknown, status = 200) {
  return Response.json(data, { status, headers: officeCacheControl });
}

export function officeNoContent() {
  return new Response(null, { status: 204, headers: officeCacheControl });
}

export async function officeError(error: unknown, request: Request) {
  let code: keyof typeof statuses;
  if (error instanceof OfficeHttpError) {
    code = error.code;
  } else {
    console.error(
      'Office request failed',
      error instanceof Error ? error.name : 'Database error',
      typeof error === 'object' && error && 'code' in error
        ? error.code
        : undefined
    );
    code = 'request_failed';
  }
  const language = request.headers
    .get('Accept-Language')
    ?.split(',')[0]
    ?.split(/[-;]/)[0]
    ?.toLowerCase();
  const t = await getTranslations({
    locale: language === 'vi' ? 'vi' : 'en',
    namespace: 'office-api',
  });
  return officeJson({ code, message: t(code) }, statuses[code]);
}

export function rethrowOfficeTreeError(error: {
  code: string;
  message: string;
}) {
  if (error.code === '23514') {
    switch (error.message) {
      case 'Office folder has live children':
        throw new OfficeHttpError('folder_not_empty');
      case 'Invalid Office folder tree':
      case 'Invalid Office parent':
      case 'Office folder tree is too deep':
        throw new OfficeHttpError('invalid_folder');
    }
  }
  // The create operation re-checks the creator's access under row locks.
  if (error.code === '42501') {
    switch (error.message) {
      case 'Office creator has no access to the destination':
      case 'Sharing beyond the workspace requires managing the destination':
        throw new OfficeHttpError('forbidden');
    }
  }
  // PostgreSQL rejects JSON strings with unsupported Unicode escape sequences.
  if (error.code === '22P05') throw new OfficeHttpError('invalid_request');
  throw error;
}
