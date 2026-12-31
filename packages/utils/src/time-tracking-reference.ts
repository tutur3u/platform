import type { TypedSupabaseClient } from '@tuturuuu/supabase';

type ReferenceError = { message: string; status: 400 | 500 };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A time tracking request's `task_id` is copied onto the session created when
 * the request is approved, so it must belong to the request's workspace
 * (task -> list -> board -> `ws_id`).
 */
export async function validateRequestTask({
  client,
  taskId,
  wsId,
}: {
  client: TypedSupabaseClient;
  taskId: string | null | undefined;
  wsId: string;
}): Promise<ReferenceError | null> {
  if (!taskId) return null;
  if (!UUID_PATTERN.test(taskId))
    return { message: 'Invalid task', status: 400 };
  const { data, error } = await client
    .from('tasks')
    .select('id, task_lists!inner(workspace_boards!inner(ws_id))')
    .eq('id', taskId)
    .maybeSingle();
  if (error) return { message: 'Failed to validate task', status: 500 };
  if (!data || data.task_lists?.workspace_boards?.ws_id !== wsId)
    return { message: 'Invalid task', status: 400 };
  return null;
}

/**
 * A time tracking request's `category_id` is copied onto the session created
 * when the request is approved, so it must belong to the request's workspace.
 */
export async function validateRequestCategory({
  categoryId,
  client,
  wsId,
}: {
  categoryId: string | null | undefined;
  client: TypedSupabaseClient;
  wsId: string;
}): Promise<ReferenceError | null> {
  if (!categoryId) return null;
  if (!UUID_PATTERN.test(categoryId))
    return { message: 'Invalid category', status: 400 };
  const { data, error } = await client
    .from('time_tracking_categories')
    .select('id')
    .eq('id', categoryId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) return { message: 'Failed to validate category', status: 500 };
  if (!data) return { message: 'Invalid category', status: 400 };
  return null;
}

/**
 * A break or request that names a break type must use one of its workspace.
 * An approved request copies the break type onto the break it creates.
 */
export async function validateBreakType({
  breakTypeId,
  client,
  wsId,
}: {
  breakTypeId?: string | null;
  client: TypedSupabaseClient;
  wsId: string;
}): Promise<ReferenceError | null> {
  if (!breakTypeId) return null;
  if (!UUID_PATTERN.test(breakTypeId))
    return { message: 'Invalid break type', status: 400 };
  const { data, error } = await client
    .from('workspace_break_types')
    .select('id')
    .eq('id', breakTypeId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) return { message: 'Failed to validate break type', status: 500 };
  if (!data) return { message: 'Invalid break type', status: 400 };
  return null;
}

/** Validates every request reference; the first failure wins. */
export async function validateRequestReferences(input: {
  breakTypeId?: string | null;
  categoryId: string | null | undefined;
  client: TypedSupabaseClient;
  taskId: string | null | undefined;
  wsId: string;
}): Promise<ReferenceError | null> {
  return (
    (await validateRequestTask(input)) ??
    (await validateRequestCategory(input)) ??
    (await validateBreakType(input))
  );
}
