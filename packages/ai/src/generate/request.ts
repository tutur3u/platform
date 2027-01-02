import { NextResponse } from 'next/server';
import { z } from 'zod';

// Room for long documents, below the smallest context window we offer
// (about 1M tokens, or roughly 4M characters of English text).
export const MAX_PROMPT_LENGTH = 1_000_000;
export const MAX_SYSTEM_PROMPT_LENGTH = 100_000;
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

const bodySchema = z.object({
  prompt: z.string().nullish(),
  accessKey: z
    .object({ id: z.string().nullish(), value: z.string().nullish() })
    .nullish(),
  configs: z
    .object({
      wsId: z.string().nullish(),
      model: z.string().nullish(),
      systemPrompt: z.string().nullish(),
      thinkingBudget: z.number().nullish(),
      includeThoughts: z.boolean().nullish(),
    })
    .nullish(),
});

const tooLarge = (error: string) =>
  NextResponse.json({ error, code: 'REQUEST_TOO_LARGE' }, { status: 413 });

/** Reads the body before any database or model work. Nothing is shortened. */
export async function readGenerateRequest(
  req: Request
): Promise<z.infer<typeof bodySchema> | Response> {
  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES) {
    return tooLarge('The request is too large.');
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid request body' },
      { status: 400 }
    );
  }

  if ((parsed.data.prompt?.length ?? 0) > MAX_PROMPT_LENGTH) {
    return tooLarge(`prompt is longer than ${MAX_PROMPT_LENGTH} characters.`);
  }
  if (
    (parsed.data.configs?.systemPrompt?.length ?? 0) > MAX_SYSTEM_PROMPT_LENGTH
  ) {
    return tooLarge(
      `systemPrompt is longer than ${MAX_SYSTEM_PROMPT_LENGTH} characters.`
    );
  }

  return parsed.data;
}
