import '@tanstack/react-start/server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { WORKSPACE_USER_CONFIG_DEFAULTS } from '@tuturuuu/tasks-ui/tu-do/shared/workspace-preference-seed';
import { readWithinBoardBudget } from '../lib/tasks/board-read-budget';

/** Stored values by id, with `null` for ids the user never stored. */
export async function readConfigValues(
  ids: readonly string[],
  signal: AbortSignal,
  query: () => PromiseLike<{
    data: { id: string; value: string | null }[] | null;
    error: unknown;
  }>
): Promise<Record<string, string | null>> {
  try {
    const { data, error } = await readWithinBoardBudget(signal, query);
    // Unread preferences load in the browser instead.
    if (error || !data) return {};
    const stored = new Map(data.map((row) => [row.id, row.value] as const));
    return Object.fromEntries(ids.map((id) => [id, stored.get(id) ?? null]));
  } catch {
    return {};
  }
}

/**
 * The verified actor's own values for the preferences every workspace page
 * uses, read in one query. The ids are a fixed list, so a page never receives
 * a preference that has its own access rule.
 */
export async function readWorkspaceUserConfigs(
  userId: string,
  signal: AbortSignal
): Promise<Record<string, string | null>> {
  try {
    const ids = Object.keys(WORKSPACE_USER_CONFIG_DEFAULTS);
    const admin = await createAdminClient({ noCookie: true });
    return await readConfigValues(ids, signal, () =>
      admin
        .from('user_configs')
        .select('id, value')
        .eq('user_id', userId)
        .in('id', ids)
        .abortSignal(signal)
    );
  } catch {
    return {};
  }
}
