/**
 * The slice of the client the default load/save use. Structural on purpose:
 * the browser client itself stays in supabase-provider.ts (allowlisted by the
 * browser session-surface guard); this module only receives it.
 */
export interface DocumentTableClient {
  from(table: string): any;
}

/** The table, column and row a provider without custom load/save uses. */
export interface SupabaseDocumentTarget {
  tableName: string;
  columnName: string;
  idName?: string;
  id: string | number;
}

/** Default durable read: the row's Yjs state column. */
export async function loadSupabaseDocumentState(
  supabase: DocumentTableClient,
  target: SupabaseDocumentTarget
) {
  const { data, error } = await supabase
    .from(target.tableName)
    .select(target.columnName)
    .eq(target.idName || 'id', target.id)
    .single();
  if (error) throw error;
  return (
    (data as { [key: string]: number[] | null } | null)?.[target.columnName] ??
    null
  );
}

/**
 * Default durable write. Returns false when saves must stop (422: the state
 * was rejected; 404: the row is gone); throws on any other error.
 */
export async function saveSupabaseDocumentState(
  supabase: DocumentTableClient,
  target: SupabaseDocumentTarget,
  content: number[],
  logger: (...args: unknown[]) => void
) {
  const { error, status } = await supabase
    .from(target.tableName)
    .update({ [target.columnName]: content })
    .eq(target.idName || 'id', target.id);
  if (!error) return true;

  logger(`save failed with status ${status}:`, error);
  if (status === 422) {
    console.warn(`Failed to save Yjs state (422 - Unprocessable Entity):`, {
      message: error.message,
      details: error.details,
      hint: error.hint,
      taskId: target.id,
    });
    logger('stopping future saves due to 422 error');
    return false;
  }
  if (status === 404) {
    console.warn(`Task ${target.id} not found, stopping saves`);
    return false;
  }
  throw error;
}

/**
 * One durable write of the encoded document. `skipped`: nothing worth saving
 * (empty or truncated state); `custom_failed` / `failed`: the custom or the
 * default write refused it.
 */
export async function writeDocumentState(
  content: number[],
  target: SupabaseDocumentTarget & {
    saveState?: (state: number[]) => Promise<boolean | undefined>;
  },
  supabase: DocumentTableClient,
  logger: (...args: unknown[]) => void
): Promise<'saved' | 'skipped' | 'custom_failed' | 'failed'> {
  if (content.length === 0) {
    logger('skipping save - empty content');
    return 'skipped';
  }
  if (content.length < 10) {
    logger('skipping save - content too small, possibly corrupted');
    return 'skipped';
  }
  logger(`saving ${content.length} bytes to database`);
  if (target.saveState) {
    if ((await target.saveState(content)) !== false) return 'saved';
    logger('custom saveState reported failure');
    return 'custom_failed';
  }
  return (await saveSupabaseDocumentState(supabase, target, content, logger))
    ? 'saved'
    : 'failed';
}
