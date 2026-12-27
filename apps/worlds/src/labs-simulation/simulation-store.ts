import {
  SIMULATION_RUN_TIMEOUT_MS,
  type SimulationStore,
} from './simulation-scheduler.ts';

/** A parameterized PostgreSQL executor connected as service_role. */
type Query = <Row>(
  sql: string,
  parameters: readonly (string | number | null)[]
) => Promise<readonly Row[]>;

export function createPostgresSimulationStore(query: Query): SimulationStore {
  return {
    async isStopped(serverId) {
      const [fence] = await query<{ stopped: boolean }>(
        `select count(*) filter (where not stopped) <> (case when $1::uuid is null then 1 else 2 end) as stopped
         from private.worlds_labs_stop_fences
         where server_id is null or server_id = $1::uuid`,
        [serverId]
      );
      return fence?.stopped !== false;
    },
    async listServers(limit) {
      const rows = await query<{ id: string }>(
        `select id from private.worlds_labs_servers
         where enabled and settings -> 'simulationCronEnabled' = 'true'::jsonb
           and exists (
             select 1 from private.worlds_labs_stop_fences
             where server_id is null and not stopped
           )
           and exists (
             select 1 from private.worlds_labs_stop_fences
             where server_id = private.worlds_labs_servers.id and not stopped
           )
         order by id limit $1::integer`,
        [limit]
      );
      return rows.map(({ id }) => id);
    },
    async claim({ serverId, tickWindowId }) {
      const [claim] = await query<{ id: string }>(
        `insert into private.worlds_labs_simulation_ticks (server_id, tick_window_id)
         values ($1::uuid, $2::text)
         on conflict (server_id, tick_window_id) where tick_window_id is not null do nothing
         returning id`,
        [serverId, tickWindowId]
      );
      if (claim) return claim.id;

      // Redelivery can close interrupted work but never reclaims a consumed key.
      await query(
        `update private.worlds_labs_simulation_ticks
         set status = 'failed', finished_at = now(), error = 'interrupted'
         where tick_window_id = $1::text and status = 'running'
           and started_at < now() - $2::integer * interval '1 millisecond'
           and ($3::uuid is null or server_id = $3::uuid)`,
        [tickWindowId, SIMULATION_RUN_TIMEOUT_MS, serverId]
      );
      return null;
    },
    async finish(claimId, { status, actions, reservedSpendUnits }) {
      await query(
        `update private.worlds_labs_simulation_ticks
         set status = $2::text, actions_count = $3::integer,
           llm_spend = $4::numeric / 10000, finished_at = now()
         where id = $1::uuid and status = 'running'`,
        [claimId, status, actions, reservedSpendUnits]
      );
    },
  };
}
