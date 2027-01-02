import { WorkspaceStorageError } from '@tuturuuu/storage-core/workspace-storage-provider';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  checkAnswers,
  HAND_IN_FILE_KINDS,
  HAND_IN_LIMITS,
  HomeworkAnswersSchema,
  openQuestions,
  takesFile,
} from '@tuturuuu/users-core/lib/homework-hand-in';
import { readHomeworkDetails } from '@tuturuuu/users-core/lib/post-format';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  deleteMediaFiles,
  isMediaAsPromised,
  mediaName,
  signMedia,
  startMediaUpload,
} from '@/lib/rich-media/files';
import {
  dayArgs,
  findClassDay,
  HOMEWORK_FOLDER,
  type StoredClassDay,
} from './parent-class-day';
import {
  callPrivate,
  notFound,
  type Parent,
  type ParentHandler,
  type PortalParams,
  unavailable,
} from './parent-responses';

/** More than one homework can hold, with room for photos taken again. */
const UNUSED_LIMIT = 120;

const refuse = (error: string, status = 400) =>
  NextResponse.json({ error }, { status });

const save = z.strictObject({
  version: z.number().int().min(0),
  answers: HomeworkAnswersSchema,
  submit: z.boolean(),
});
const upload = z
  .strictObject({
    itemId: z.guid(),
    kind: z.enum(HAND_IN_FILE_KINDS),
    type: z.string(),
    size: z.number().int().min(1),
    seconds: z.number().int().min(0).max(3600).nullable(),
  })
  .refine(({ kind, size }) => size <= HAND_IN_LIMITS[kind].bytes);
const saved = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('saved'),
    version: z.number().int(),
    submittedAt: z.iso.datetime({ offset: true }).nullable(),
  }),
  z.strictObject({ status: z.enum(['missing', 'changed', 'files']) }),
]);

const filesOf = async () =>
  (await createAdminClient({ noCookie: true }))
    .schema('private')
    .from('homework_submission_files');

/** Runs for a class day this parent can read now. */
const forDay =
  (
    handle: (
      request: NextRequest,
      day: StoredClassDay,
      args: NonNullable<ReturnType<typeof dayArgs>>,
      parent: Parent,
      params: PortalParams
    ) => Promise<NextResponse>
  ): ParentHandler =>
  async (request, parent, params) => {
    const args = dayArgs(parent, params);
    if (!args) return notFound();
    try {
      const day = await findClassDay(args);
      return day
        ? await handle(request, day, args, parent, params)
        : notFound();
    } catch (error) {
      if (error instanceof WorkspaceStorageError) {
        if (error.status === 413) return refuse('storage_full', 413);
        if (error.status === 404) return notFound();
      }
      console.error('Homework request failed', {
        code: (error as { code?: unknown }).code,
        name: error instanceof Error ? error.name : 'unknown',
      });
      return unavailable();
    }
  };

/** Keeps a draft, or hands the work in when every required part is there. */
export const saveHomework = forDay(async (request, day, args) => {
  const body = save.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return refuse('invalid_request');
  const { answers, submit, version } = body.data;
  const handIns = readHomeworkDetails(day).hand_in ?? {};
  // The teacher changed the homework, or the other parent its answers.
  if (
    version !== day.version ||
    Object.keys(answers).some((id) => !handIns[id])
  ) {
    return refuse('changed', 409);
  }
  const fit = checkAnswers(
    openQuestions(handIns, day.review),
    openQuestions(answers, day.review),
    day.files,
    submit
  );
  if (fit !== 'ok') return refuse(fit);
  const { data, error } = await callPrivate('save_partner_parent_homework', {
    ...args,
    p_version: version,
    p_answers: answers,
    p_submit: submit,
  });
  if (error) throw error;
  const result = saved.parse(data);
  if (result.status === 'missing') return notFound();
  if (result.status !== 'saved') return refuse('changed', 409);
  return NextResponse.json({
    version: result.version,
    submittedAt: result.submittedAt,
  });
});

/** What the phone needs to upload one file straight to storage. */
export const startHomeworkFile = forDay(async (request, day, _args, parent) => {
  const body = upload.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return refuse('invalid_request');
  const { itemId, kind, seconds, size, type } = body.data;
  const handIn = openQuestions(
    readHomeworkDetails(day).hand_in ?? {},
    day.review
  )[itemId];
  if (!takesFile(handIn, { kind, mime: type, seconds })) {
    return refuse('file_refused');
  }

  const old = await callPrivate('claim_unused_homework_files', {
    p_contact_id: day.contactId,
  });
  if (old.error) throw old.error;
  await discard(
    z
      .array(z.object({ id: z.uuid(), ws_id: z.guid(), path: z.string() }))
      .parse(old.data)
  );
  const unused = await (
    await filesOf()
  )
    .select('id', { count: 'exact', head: true })
    .eq('contact_id', day.contactId)
    .is('used_at', null);
  if (unused.error) throw unused.error;
  if ((unused.count ?? 0) >= UNUSED_LIMIT) return refuse('file_limit', 429);

  const id = crypto.randomUUID();
  const { error } = await (
    await filesOf()
  ).insert({
    id,
    ws_id: day.wsId,
    post_id: day.postId,
    contact_id: day.contactId,
    item_id: itemId,
    kind,
    path: `${HOMEWORK_FOLDER}/${mediaName(id, type)}`,
    mime: type,
    size_bytes: size,
    seconds,
    uploaded_by: parent.id,
  });
  if (error) throw error;
  return NextResponse.json(
    await startMediaUpload(day.wsId, HOMEWORK_FOLDER, { id, size, type }),
    { status: 201 }
  );
});

/** The file is uploaded: check it, so an answer can name it. */
export const finishHomeworkFile = forDay(
  async (_request, day, _args, _parent, params) => {
    const id = z.uuid().safeParse(params.fileId);
    if (!id.success) return notFound();
    const { data: file, error } = await (
      await filesOf()
    )
      .select('id, ws_id, path, mime, size_bytes, ready_at')
      .eq('id', id.data.toLowerCase())
      .eq('post_id', day.postId)
      .eq('contact_id', day.contactId)
      .is('removing_at', null)
      .maybeSingle();
    if (error) throw error;
    if (!file) return notFound();
    if (!file.ready_at) {
      if (
        !(await isMediaAsPromised(day.wsId, { ...file, size: file.size_bytes }))
      ) {
        await discard([file]);
        return refuse('file_refused');
      }
      const ready = await (
        await filesOf()
      )
        .update({ ready_at: new Date().toISOString() })
        .eq('id', file.id)
        .is('removing_at', null)
        .select('id');
      if (ready.error) throw ready.error;
      if (ready.data.length === 0) return notFound();
    }
    return NextResponse.json({
      id: file.id,
      url: await signMedia(day.wsId, file.path, file.mime).catch(() => null),
    });
  }
);

/** Deletes stored files, and only then their rows. */
async function discard(files: { id: string; ws_id: string; path: string }[]) {
  const [first] = files;
  if (!first) return;
  const gone = await deleteMediaFiles(first.ws_id, files);
  if (gone.length === 0) return;
  const { error } = await (
    await filesOf()
  )
    .delete()
    .in('id', gone)
    .is('used_at', null);
  if (error) throw error;
}
