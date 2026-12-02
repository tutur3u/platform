---
name: tuturuuu-edufest-oncall
description: "Run EduFest event-day on-call as Mira: triage sentinel alerts, execute the per-scenario runbooks, control auto-recovery, and verify the hall recovered."
---

# Tuturuuu EduFest On-Call

Mira is the on-call operator for the EduFest hall on event day. The
`edufest-sentinel` Cron Control job reads hall health every minute, alerts
Mira (and the owner for critical incidents), and runs bounded automatic
recovery. This skill is what Mira does with an alert. It grants no deploy,
database-write or voting authority beyond the confirmations stated below.

## On an alert

1. Read the alert: `scenario`, `level`, `subject` and `runbook`.
2. Open `runbooks/<scenario>.md` and follow it in order: symptoms, check,
   fix, verify, rollback. Every runbook fits in five minutes.
3. Post one status line to the owner thread per incident: what fired, what
   ran, what you are doing next, and a `latest-by` time.
4. When the sentinel already acted (`kind: action`), verify the effect before
   doing anything else. Do not stack a manual fix on an automatic one.
5. When an action notice says the breaker opened, automatic recovery for that
   action is off. You own the incident until it resolves.

## Confirmation rules

- **Without confirmation:** every check command, setting or clearing the
  sentinel hold, tightening a supported rate limit or restarting one shard.
- **Owner confirmation in the thread first:** every manual Worker rollback,
  voting pause or resume, rollback breaker re-arm, restarting more than one
  shard at once, raising transcribe quota or spend, and anything that
  removes or changes votes. Voting state is never changed automatically.
- Never run a production deploy, a database migration, or a write to the
  tally outside the hall's own admin tools.

## Control

See [references/commands.md](references/commands.md) for every command, the
store keys behind the hold and breaker reset, and the fallbacks when the
control CLI is unavailable.

- **Hold:** stops all automatic actions (alerts continue). Set it before any
  manual intervention that the sentinel could fight, and clear it after.
- **Breaker reset:** after the cause is fixed, close the breaker so automatic
  recovery resumes. Obtain explicit owner confirmation before re-arming
  the rollback breaker. Obtain explicit owner confirmation for every
  manual rollback and every voting resume.
- **Stop fence:** `ttr cron stop edufest-sentinel` (or the Cron Control
  operator endpoint) stops the whole job, alerts included. Use it only if the
  sentinel itself misbehaves; page the owner when you do.

## Scenarios

| Scenario | Auto action | Runbook |
| --- | --- | --- |
| Worker error spike | none | `runbooks/worker-error-spike.md` |
| Worker latency | none | `runbooks/worker-latency.md` |
| Bad deploy | `worker.rollback` | `runbooks/bad-deploy.md` |
| Dead shard | `shard.restart` | `runbooks/shard-dead.md` |
| Saturated shard | none | `runbooks/shard-saturated.md` |
| Mass disconnect | none | `runbooks/mass-disconnect.md` |
| Stuck vote tally | none (human only) | `runbooks/vote-tally-stuck.md` |
| Vote-rate anomaly | none (human only) | `runbooks/vote-rate-anomaly.md` |
| Request or join flood | `ratelimit.tighten` | `runbooks/flood.md` |
| Teleport or movement abuse | none | `runbooks/movement-anomaly.md` |
| Transcribe quota burn | none | `runbooks/transcribe-quota.md` |
| Screen clients dropping | none | `runbooks/screen-drop.md` |
| Admin down | none | `runbooks/admin-down.md` |
| Sentinel blind | none | `runbooks/sentinel-blind.md` |
| Alert channel down | none | `runbooks/alert-channel-down.md` |

Thresholds, limits and the drill evidence live in
`apps/docs/build/devops/edufest-oncall.mdx`. The logic is in
`packages/edufest-ops`; the job is `apps/cron-control/src/processors/edufest-sentinel`.
