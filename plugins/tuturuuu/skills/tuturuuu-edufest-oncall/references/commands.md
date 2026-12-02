# EduFest on-call commands

For production, sign in with `ttr edufest login --target production`. The session lasts up to 15 minutes. Sign in again if it expires. Every production mutation requires `--confirm-production` and a `--reason`. Destructive commands also require `--yes`. Keep credentials out of threads and evidence.

## Read

| Need | Command |
| --- | --- |
| Hall live counts | `ttr edufest status` |
| Traffic and joins | `ttr ieeai handbook stats --edufest traffic --range 24h` |
| Vote, QR, saturation and error anomalies | `ttr ieeai handbook stats --edufest anomalies --range 24h` |
| Health and shards | `ttr edufest recover health`, then inspect the affected shard |
| Current version and rollout mix | `ttr edufest recover version` and `ttr edufest recover mix` |
| Sentinel incidents and action audit | Mastermind store key `edufest:sentinel:state` |

## Act

| Action | Command or control | Confirmation |
| --- | --- | --- |
| Hold automatic recovery | Set `edufest:sentinel:hold` in the Mastermind store to JSON `{ "by": "mira", "reason": "...", "until": <unix ms> }` | — |
| Release the hold | Delete `edufest:sentinel:hold` | — |
| Re-arm a recovery breaker | Write a JSON array of action kinds to `edufest:sentinel:reset-breakers`. Cron Control consumes it after the state update wins. | Explicit owner confirmation for `worker.rollback` |
| Restart a shard | `ttr edufest recover restart-shard <n>` | — |
| Tighten or restore a limit | `ttr edufest ops limits <key> <value>` or `ttr edufest ops limits <key> default` | — |
| Disable or enable a Hall feature | `ttr edufest ops kill <feature> on\|off`. Setting the kill switch to `on` disables the feature. | Explicit owner confirmation before resuming voting |
| Change the voting window | `ttr edufest votes close`, `ttr edufest votes open`, or `ttr edufest votes extend --until <time>` | Explicit owner confirmation before resuming voting |
| Roll the Hall Worker back | `ttr edufest recover rollback <version-id>` | Explicit owner confirmation for every manual rollback |
| Stop or resume the sentinel | `POST /control/jobs/edufest-sentinel/stop` or `/resume` with the Cron Control operator token | Page the owner |

Set a human hold before a manual intervention that could overlap sentinel recovery. Record owner confirmation in the incident thread before a manual Worker rollback, voting resume, or rollback breaker re-arm. The confirmation applies to that specific action and target.
