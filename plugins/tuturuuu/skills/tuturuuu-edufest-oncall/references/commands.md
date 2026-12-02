# EduFest on-call commands

The `ttr edufest …` control and monitor CLI is the first choice for every
check. Where a verb is not in the installed CLI yet, the fallback in the same
row gives the same answer. Never paste a token into a thread; credentials come
from the named environment variables.

## Read

| Need | Command | Fallback |
| --- | --- | --- |
| Hall live counts | `ttr edufest status` | `ttr ieeai handbook stats --edufest live` |
| Traffic and joins | `ttr edufest traffic` | `ttr ieeai handbook stats --edufest traffic --range 24h` |
| Vote velocity, QR clusters, saturation, error rate | `ttr edufest anomalies` | `ttr ieeai handbook stats --edufest anomalies --range 24h` |
| Full health snapshot (shards, tally, transcribe, screen) | `ttr edufest health` | `curl -fsS -H "Authorization: Bearer $EDUFEST_SENTINEL_OBS_TOKEN" https://showcase.ieeai.net/edufest/api/obs/health` |
| One shard | `ttr edufest shards --id <shard>` | the `shards[]` entry in the health snapshot |
| Sentinel state, open incidents, audit | `ttr edufest sentinel status` | Mastermind store key `edufest:sentinel:state` |
| Hall Worker versions | `ttr edufest versions` | `wrangler versions list --name <hall worker>` (read-only) |

## Act

| Action | Command | Confirmation |
| --- | --- | --- |
| Hold automatic recovery | `ttr edufest sentinel hold --minutes 30 --reason "<why>"` (store key `edufest:sentinel:hold`, JSON `{ "by": "mira", "reason": "...", "until": <unix ms> }`) | none |
| Release the hold | `ttr edufest sentinel hold --clear` (delete the key) | none |
| Close a breaker | `ttr edufest sentinel reset <action-kind>` (store key `edufest:sentinel:reset-breakers`, JSON array of action kinds; consumed once) | none |
| Restart or rebalance one shard | `ttr edufest shard restart <shard>` / `ttr edufest shard rebalance <shard>` | none for one shard |
| Tighten or restore the rate limit | `ttr edufest ratelimit tighten --factor 0.5 --minutes 15` / `ttr edufest ratelimit restore` | none |
| Kill switch | `ttr edufest killswitch <teleport\|transcribe-live> on\|off` | none for these two |
| Pause or resume voting | `ttr edufest voting pause\|resume` | owner |
| Roll the hall Worker back | `ttr edufest rollback --to <version-id>`; equivalent: `wrangler rollback <version-id> --name <hall worker>` | owner, unless the sentinel already ran it |
| Stop the whole sentinel | `POST https://<cron-control host>/control/jobs/edufest-sentinel/stop` with the Cron Control operator token; `.../resume` to restart | page the owner |

All hall actions go through the hall ops endpoint (`POST /api/ops/actions`,
bearer `EDUFEST_SENTINEL_OPS_TOKEN`, `Idempotency-Key` header), the same one the
sentinel uses, so a repeat with the same key is a no-op and every action is in
the hall's audit log.
