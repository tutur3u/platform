type TaskUpdateRpcResult = { error: { code?: string } | null };

let warnedMissingRequireActive = false;

/**
 * Runs a task update RPC (`update_task_with_relations` or
 * `update_task_fields_with_actor`). When `requireActive` is set, the call
 * passes `p_require_active: true` so the database skips a trashed task.
 *
 * Apps deploy before the production migration job. Against a schema without
 * migration 20261201030100_task_rpc_require_active, PostgREST answers PGRST202
 * (no function matches those arguments). The call then runs `fallback` when
 * one is given, or retries the RPC once without the flag, which writes without
 * the database's trashed-task check. Any other error is returned as is. Remove
 * this fallback once that migration has applied in every environment.
 *
 * This is the only module that names the flag; the
 * `scripts/ci/task-require-active-rpc-guard.js` guard enforces that.
 */
export async function runTaskUpdateRpc<
  Args extends object,
  Result extends TaskUpdateRpcResult,
  FallbackResult extends TaskUpdateRpcResult = Result,
>(
  args: Args,
  requireActive: boolean,
  run: (rpcArgs: Args & { p_require_active?: boolean }) => PromiseLike<Result>,
  fallback?: () => PromiseLike<FallbackResult>
): Promise<Result | FallbackResult> {
  if (!requireActive) return run(args);

  const result = await run({ ...args, p_require_active: true });
  if (result.error?.code !== 'PGRST202') return result;

  if (!warnedMissingRequireActive) {
    warnedMissingRequireActive = true;
    console.warn('Task update RPC fell back without p_require_active', {
      code: result.error.code,
    });
  }
  return fallback ? fallback() : run(args);
}
