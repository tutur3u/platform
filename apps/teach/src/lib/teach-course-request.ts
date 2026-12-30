import {
  requireTeachWorkspaceAccess,
  validateTeachCourse,
} from '@tuturuuu/education-core/teach/api';
import type { PermissionId } from '@tuturuuu/types/db';
import { NextResponse } from 'next/server';
import type { z } from 'zod';
import type { SessionAuthContext } from './api-auth';

/** Route settings shared by the class routes that read, or that write. */
export const TEACH_READ = {
  allowAppSessionAuth: { targetApp: 'teach' },
  rateLimit: { maxRequests: 120, windowMs: 60_000 },
} as const;
export const TEACH_WRITE = {
  allowAppSessionAuth: { targetApp: 'teach' },
  rateLimit: { maxRequests: 60, windowMs: 60_000 },
} as const;
/** Marks save one student at a time while a teacher types down a class. */
export const TEACH_MARKING = {
  allowAppSessionAuth: { targetApp: 'teach' },
  rateLimit: { maxRequests: 240, windowMs: 60_000 },
} as const;

export function badRequest(message: string, errors?: unknown) {
  return NextResponse.json({ message, errors }, { status: 400 });
}

export function serverError(message: string, error: unknown) {
  console.error(message, { error });
  return NextResponse.json({ message }, { status: 500 });
}

/** The request's JSON when it fits the schema, or the 400 to answer with. */
export async function readBody<T extends z.ZodType>(
  request: Request,
  schema: T
): Promise<{ data: z.output<T> } | NextResponse> {
  const body: unknown = await request.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  return parsed.success
    ? { data: parsed.data }
    : badRequest('Invalid request body', parsed.error.issues);
}

/**
 * The class a request names and what the actor may do with it, or the response
 * to send when the route params, the permission or the class do not hold.
 */
export async function resolveTeachCourse<
  T extends z.ZodType<{ courseId: string; wsId: string }>,
>({
  context,
  params,
  permission,
  schema,
}: {
  context: SessionAuthContext;
  params: unknown;
  permission: PermissionId | PermissionId[];
  schema: T;
}) {
  const parsed = schema.safeParse(await params);
  if (!parsed.success) {
    return badRequest('Invalid route params', parsed.error.issues);
  }
  const access = await requireTeachWorkspaceAccess({
    context,
    permission,
    wsId: parsed.data.wsId,
  });
  if (access instanceof NextResponse) return access;

  const course = await validateTeachCourse({
    courseId: parsed.data.courseId,
    db: access.sbAdmin,
    wsId: access.normalizedWsId,
  });
  if (!course) {
    return NextResponse.json({ message: 'Course not found' }, { status: 404 });
  }
  return { access, params: parsed.data };
}
