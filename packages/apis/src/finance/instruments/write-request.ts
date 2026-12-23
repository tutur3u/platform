import { NextResponse } from 'next/server';
import type { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  type FinanceRouteContext,
  getFinanceRouteContext,
  missingFinancePermissionResponse,
} from '../request-access';
import {
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  isMissingInstrumentSchemaError,
  mapInstrumentRpcError,
  type RpcErrorLike,
} from './shared';

export interface InstrumentRouteParams {
  params: Promise<{ wsId: string }>;
}

/** Longest request body, in bytes. An import holds a whole file. */
export const MAX_BODY_BYTES = 200_000;
export const MAX_IMPORT_BYTES = 1_000_000;

/** One request saves at most this many lots or coupons. */
export const MAX_LINES = 200;

type InstrumentWrite<T> =
  | { response: NextResponse; data?: never; context?: never }
  | { response?: never; data: T; context: FinanceRouteContext };

/**
 * What every request that changes certificates goes through first: the feature
 * is on, the caller may manage finance in this workspace, and the body is one
 * this route knows.
 */
export async function readInstrumentWrite<S extends z.ZodType>(
  req: Request,
  { params }: InstrumentRouteParams,
  authContext: FinanceRouteAuthContext | undefined,
  schema: S,
  { maxBytes = MAX_BODY_BYTES, name }: { maxBytes?: number; name: string }
): Promise<InstrumentWrite<z.output<S>>> {
  if (!isFinanceInstrumentsEnabled()) {
    return { response: instrumentsDisabledResponse() };
  }
  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
  if (access.response) return { response: access.response };
  if (access.context.permissions.withoutPermission('manage_finance')) {
    return { response: missingFinancePermissionResponse() };
  }

  const refuse = (status: number, body: object) => ({
    response: NextResponse.json(body, { status }),
  });
  const tooLarge = { message: `The ${name} is too large. Nothing was saved.` };
  if (Number(req.headers.get('content-length') ?? 0) > maxBytes) {
    return refuse(413, tooLarge);
  }
  let body: unknown;
  try {
    const text = await req.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      return refuse(413, tooLarge);
    }
    body = JSON.parse(text);
  } catch {
    return refuse(400, { message: 'Invalid JSON body' });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return refuse(400, {
      errors: parsed.error.issues,
      message: `Invalid ${name} payload`,
    });
  }
  return { context: access.context, data: parsed.data };
}

const REST = /^Linked transaction has a rest of (\d+(?:\.\d+)?) /u;

/**
 * The answer to a refused write. A payment larger than its entries is told apart
 * with its rest, so a person can look at the difference and confirm it.
 */
export function instrumentWriteError(error: RpcErrorLike): NextResponse {
  if (isMissingInstrumentSchemaError(error)) {
    return NextResponse.json(
      {
        message:
          'This cannot be saved yet. Nothing was saved. Try again later.',
      },
      { status: 503 }
    );
  }
  const rest = REST.exec(error.message ?? '')?.[1];
  if (error.code === '22000' && rest) {
    return NextResponse.json(
      {
        code: 'link_rest',
        message: `The transaction is ${rest} more than its entries. Nothing was saved. Enter what is missing, or confirm the difference.`,
        rest: Number(rest),
      },
      { status: 409 }
    );
  }
  return mapInstrumentRpcError(error);
}
