import { z } from 'zod';
import { ways } from './attempt';
import { channelNames, mayBegin } from './channels';

const question = z.strictObject({
  channel: z.enum(channelNames),
  version: z.string().min(1).max(64),
});

/** The ways in the browser that this build may show. None is an empty list. */
export function offeredWays(params: URLSearchParams) {
  const asked = question.safeParse(Object.fromEntries(params)).data;
  const isOffered =
    asked !== undefined && mayBegin(asked.channel, asked.version, false);
  return Response.json(
    { ways: isOffered ? ways : [] },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
