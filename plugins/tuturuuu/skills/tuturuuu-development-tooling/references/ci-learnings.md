# CI measurement and flake review

Before changing job topology, record the source SHA, workflow path, job name, matrix identity, runner environment and exact command. Compare job creation-to-start and start-to-completion separately. Report whether the start metric uses a job timestamp or a workflow proxy. Track skipped, canceled and unfinished jobs independently, with denominators and timing coverage.

Pair a failed job with a later successful attempt of the same run, source SHA, workflow, job, and observed runner environment. Count failure attempts against all failures and separately against failures with comparable retries. A recovered job may reflect a dependency, runner, or artifact failure. Name a flaky test only when the failed assertion and the test's execution and pass on retry are both evidenced. Keep unconfirmed candidates visible without treating them as verified flakes.

Fix reproducible defects at the source. For a confirmed nondeterministic test, control the implicated clock, state, network, or scheduling dependency without weakening the assertion. Use quarantine only when the owner records the evidence, tracking issue, expiration and restoration check. Keep the test visible and continue running it under the quarantine procedure.

For a shard change, compare the old and new exact test inventories, command exits and coverage outputs. Retain stable required checks and the complete Root script policy gate. Report cold and warm setup time, critical-path wall time, runner-minutes, cancellations and runner pool capacity. A failed install or absent artifact carries its own cause and contributes no test result.

Refresh the Test workspace timing snapshot from successful, cold hosted
`--coverage` runs. Use the Meet Core Vitest suite's per-file timings for its
partition snapshot. Compare the sorted union of all four
`vitest list --filesOnly --shard=N/4` outputs with the unsharded discovery.
Check the distinct coverage output folders and the signed cache and local
fallback paths before attributing a runtime improvement to either cache.

Keep the daily entry short. Record the UTC sampling window, measurement scope and missing data, previous and current queue and execution percentiles, recovered and unconfirmed failures, accepted change and rollback conditions. Link the evidence and exact source. Use the existing CI optimization cadence and record results only when the workflow or measurement changed.

## Daily routine

A scheduled agent runs once a day. It appends the measured sample with
`node scripts/ci/ci-daily-sample.js --append plugins/tuturuuu/skills/tuturuuu-development-tooling/references/ci-learnings.md --note "<lesson>"`,
investigates the slowest jobs, the longest queues and any failed-then-passed
job, lands one verified improvement or flake fix on `main`, and records the
lesson in the note: the cause, the change with its commit, and the rollback
condition. When nothing changed, the note says what was checked. Run
`bun fleet:ci` to validate a change across the fleet before pushing.

## 2026-11-19 | Main timing and retry sample

GitHub Actions listed 16,675 workflows on main from 12 November at 10:00 through 19 November at 10:00 ICT. There were 6,369 canceled and 59 unfinished workflows. The job sample covered 1,525 workflows, including all 37 workflows with retries, and returned 6,359 job records. It recorded 942 canceled jobs, 79 unfinished jobs and 6,393 observed runner-minutes. The runner-minute estimate includes jobs canceled after starting and omits jobs without a terminal execution interval.

| Job | Queue p50/p90 (n) | Execution p50/p90 (n) |
| --- | ---: | ---: |
| CodeQL JavaScript and TypeScript analysis | 65/218 s (31) | 1,375/1,671 s (25) |
| Mobile tests, shard 1 | 139/1,922 s (16) | 1,182/1,374 s (16) |
| Root script tests | 45/257 s (30) | 324/357 s (30) |
| Unit tests, shard 0 | 77/289 s (30) | 86/435 s (30) |
| Test admission check | 105/948 s (32) | 11/15 s (32) |

The CodeQL analysis step took a median of 1,323.5 s across 24 successful jobs. Keep its Security-owned coverage and schedule. The mobile test step took 1,195.5 s across 12 successful jobs, with median setup under one minute. Prioritize timing-weighted mobile test allocation with the mobile owner and Forge. Compare exact suite inventories and execution on matched sources before changing shard topology.

The prior sample's Root median queue and execution were 115 and 306 s. This sample measured 45 and 324 s. The samples overlap and use different recent-run quotas, so a matched-source comparison is still required to attribute any improvement. Six daily probes of one successful hosted unit shard showed three fully warm and three mixed Turbo task totals. Two days had no qualifying sample. Mark cold or warm only with explicit task-cache evidence.

One of 179 failed job attempts recovered, and three attempts had a comparable retry. The recovered attempt failed fetching an npm package during strict Mintlify validation. Matching hosted image versions and exact job logs establish a setup recovery. The sample establishes zero fail-then-pass test assertions and supports no quarantine. Keep the original assertion and attempt identity when investigating a timeout. [Mintlify run](https://github.com/tutur3u/platform/actions/runs/44057985423)

## 2026-11-19 | Daily CI sample

Window 2026-11-18T17:43 to 2026-11-19T17:43 UTC, main branch: 1000 workflow runs (625 success, 136 cancelled, 96 queued, 54 failure, 38 pending, 36 skipped, 15 in_progress). Job timing covers 80 sampled runs; execution uses successful jobs only.

| Slowest workflows (wall) | p50 / p90 (n) |
| --- | ---: |
| mobile | 42.7 min / 64.8 min (3) |
| Teach Cloudflare Source | 42.6 min / 74.9 min (7) |
| Nova Cloudflare Source | 41.3 min / 75.1 min (8) |
| Chat Cloudflare Source | 40.0 min / 75.8 min (8) |
| Forms Cloudflare Source | 38.8 min / 68.7 min (8) |
| Apps Cloudflare Source | 38.4 min / 61.6 min (9) |

| Slowest jobs (execution) | p50 / p90 (n) | queue p90 |
| --- | ---: | ---: |
| mobile / Mobile Tests (1) | 22.4 min / 24.0 min (2) | 2.1 min |
| mobile / Mobile Tests (0) | 21.7 min / 23.9 min (2) | 2.8 min |
| CodeQL Manual Fallback / Analyze (javascript-typescript) | 19.0 min / 20.8 min (3) | 64 s |
| Finance Cloudflare Source / native-production / validate | 4.3 min / 4.3 min (1) | 7.1 min |
| Public schema guard / contract | 3.3 min / 3.3 min (1) | 7.0 min |
| Tutoring teacher hours foundation / contract | 3.2 min / 3.2 min (1) | 7.0 min |

Longest queues (p90): Oxc Check / check-ci / Check CI Config 34.3 min; Coordination Cloudflare / check-ci / Check CI Config 31.1 min; Pay Cloudflare Source / check-ci / Check CI Config 28.8 min; Forms Cloudflare Source / check-ci / Check CI Config 26.7 min.
Failed then passed on a later attempt: none. Treat these as flake candidates until the failed assertion is confirmed.

Baseline before main coalescing (74ca3852f4). Workflow wall time was mostly queue: Cloudflare Source runs took 38-41 min p50 while their jobs executed in 2-7 min, and tiny Check CI Config jobs queued up to 30 min, because 26 workflows gave every main SHA its own group and each push to a shared package queued about five jobs in each of 23 Cloudflare Source workflows. 74ca3852f4 moves Cloudflare Source, docs/SEO, Test and Type Check to one shared main group without cancelling: the active run finishes and only the pending run is replaced. CodeQL (per-tip security baseline) and Oxc (job-level locks) keep per-SHA groups. Rollback condition: a promotion or release gate that needs evidence for an intermediate main SHA. Also fixed: the SDK portable closure test expected 28 sources after task-history joined (7a246d8107), and web Vitest pins apps/web/tsconfig.json (d69934ece9) because Oxc tsconfig discovery walks past tsconfig files that do not include a test and, in a worktree nested in another checkout, reached that checkout's unresolvable package configs. A changed web Vitest config runs the whole web suite in bun check:changed, which needs an owned Redis: wrap it with scripts/fleet-ci/with-redis.sh. Under host load, subprocess and crypto tests with fixed 0.4-7 s budgets time out on fleet Macs (sdk-qualification-phase, qualify-sdk-package, native-integrity-apple, agent-quota positional admission); they passed on hosted runners, so they stay unconfirmed flake candidates.

## 2026-11-20 | Daily CI sample

Window 2026-11-19T00:34 to 2026-11-20T00:34 UTC, main branch: 1000 workflow runs (531 success, 227 cancelled, 110 failure, 47 queued, 43 skipped, 31 pending, 11 in_progress). Job timing covers 120 sampled runs; execution uses successful jobs only.

| Slowest workflows (wall) | p50 / p90 (n) |
| --- | ---: |
| Mobile Build Android | 69.0 min / 69.0 min (1) |
| mobile | 64.1 min / 64.1 min (1) |
| Inventory Cloudflare Source | 42.7 min / 50.6 min (4) |
| Workspace Cloudflare Source | 42.1 min / 50.2 min (4) |
| Mobile Build Linux | 41.0 min / 41.0 min (1) |
| Hive Cloudflare Source | 39.3 min / 49.9 min (4) |

| Slowest jobs (execution) | p50 / p90 (n) | queue p90 |
| --- | ---: | ---: |
| CodeQL Manual Fallback / Analyze (javascript-typescript) | 22.7 min / 22.7 min (1) | 27 s |
| Mobile Build Android / Build Android APK (Development) | 17.4 min / 17.4 min (1) | 9 s |
| Mail Calendar Tasks builds / calendar-native | 9.0 min / 9.0 min (1) | 47 s |
| Workspace Cloudflare Source / native / validate | 3.9 min / 3.9 min (1) | 7.9 min |
| Mail Calendar Tasks builds / build (web) | 3.8 min / 4.6 min (2) | 2.3 min |
| Infrastructure Cloudflare Source / native / validate | 3.8 min / 3.8 min (1) | 4.5 min |

Longest queues (p90): Oxc Check / check-ci / Check CI Config 28.8 min; Lettin Cloudflare / check-ci / Check CI Config 27.9 min; Rewise Cloudflare Source / check-ci / Check CI Config 23.1 min; i18n Check / check-ci / Check CI Config 22.6 min.
Failed then passed on a later attempt: none. Treat these as flake candidates until the failed assertion is confirmed.

No workflow change. Check CI Config queues stay hosted-pool saturation, not concurrency: in one Native Mail main run the affected-gate job queued 18 s and check-ci, created 21 s later on the same ubuntu-latest label, queued 16 min. Each package-touching main push starts about 37 affected-gate jobs that only emit run=true off pull requests yet take a hosted slot and a billed minute each. Skipping the gate on non-PR events needs status-function guards on every consumer, which affected-gate-workflows.test.js forbids so a failed upstream cannot release a production job; the change needs the Cloudflare Source owner and a consumer-guard redesign, not a daily edit. Native Mail main failures are production upload refusals in the cutover lane, not flakes. No failed-then-passed job, so no flake fix.

## 2026-11-21 | Daily CI sample

Window 2026-11-20T01:47 to 2026-11-21T01:47 UTC, main branch: 1000 workflow runs (715 success, 117 cancelled, 96 failure, 39 skipped, 20 queued, 10 in_progress, 3 pending). Job timing covers 120 sampled runs; execution uses successful jobs only.

| Slowest workflows (wall) | p50 / p90 (n) |
| --- | ---: |
| mobile | 29.8 min / 58.5 min (5) |
| Ai Cloudflare Source | 23.6 min / 31.8 min (10) |
| Apps Cloudflare Source | 23.5 min / 40.3 min (10) |
| Pay Cloudflare Source | 22.6 min / 30.8 min (9) |
| Coordination Cloudflare | 21.6 min / 21.6 min (1) |
| Learn Cloudflare Source | 21.6 min / 32.6 min (9) |

| Slowest jobs (execution) | p50 / p90 (n) | queue p90 |
| --- | ---: | ---: |
| Test / Unit test shard (1) | 9.8 min / 9.8 min (1) | 96 s |
| Test / Unit test shard (2) | 8.8 min / 8.8 min (1) | 114 s |
| Test / Unit test shard (3) | 7.5 min / 7.5 min (1) | 63 s |
| Meet Cloudflare / validate | 6.9 min / 8.4 min (2) | 15 s |
| Workspace Cloudflare Source / native / validate | 4.0 min / 4.1 min (2) | 3.3 min |
| TypeScript Type Check / Type Check | 3.7 min / 5.9 min (2) | 43 s |

Longest queues (p90): Deploy Coordinator Cloudflare / check-ci / Check CI Config 17.0 min; Cron Control Cloudflare / check-ci / Check CI Config 15.6 min; i18n Check / check-ci / Check CI Config 14.1 min; Periodic report delivery database contract / check-ci / Check CI Config 13.7 min.
Failed then passed on a later attempt: none. Treat these as flake candidates until the failed assertion is confirmed.

Coalescing from 74ca3852f4 holds: Cloudflare Source wall p50 fell from 38-43 min to 22-24 min and Check CI Config queue p90 from 28-34 min to about 16 min. No failed-then-passed job, so no flake fix. SDK dev channel stayed red on main because packages/sdk/scripts/portable-build.test.cjs compared the staged closure with a hardcoded count (29) that dde408aea6 outgrew by approving users-link-actions.ts; it is the third drift of that count. ec1c821302 exports the approved set and asserts the staged closure equals it, so a new approval needs no test edit and a stale approval fails. Rollback condition: an approved module that is intentionally unreachable from the portable entries. Mobile Tests and the Tutoring absence credit foundation contract fail on consecutive main SHAs with no recovered retry, so they are owner defects, not flakes.

## 2026-11-24 | Daily CI sample

Window 2026-11-23T00:36 to 2026-11-24T00:36 UTC, main branch: 1000 workflow runs (832 success, 67 queued, 29 skipped, 29 failure, 25 cancelled, 12 in_progress, 5 pending, 1 waiting). Job timing covers 120 sampled runs; execution uses successful jobs only.

| Slowest workflows (wall) | p50 / p90 (n) |
| --- | ---: |
| Pay Cloudflare Source | 37.8 min / 58.1 min (10) |
| Shortener Cloudflare Source | 37.0 min / 53.8 min (10) |
| Learn Cloudflare Source | 36.7 min / 45.6 min (10) |
| Finance Cloudflare Source | 36.7 min / 54.2 min (11) |
| Rewise Cloudflare Source | 36.6 min / 48.2 min (10) |
| Inventory Cloudflare Source | 36.4 min / 51.7 min (10) |

| Slowest jobs (execution) | p50 / p90 (n) | queue p90 |
| --- | ---: | ---: |
| Mobile Build Linux / Build Linux (Development) | 21.5 min / 21.5 min (1) | 19 s |
| Mail Calendar Tasks builds / calendar-native | 13.2 min / 15.1 min (4) | 3.0 min |
| Meet Cloudflare / validate | 9.2 min / 9.5 min (2) | 2.6 min |
| Test / Unit test shard (2) | 9.1 min / 10.4 min (3) | 2.1 min |
| TypeScript Type Check / Type Check | 8.4 min / 8.4 min (1) | 94 s |
| Test / Unit test shard (1) | 7.6 min / 8.2 min (4) | 103 s |

Longest queues (p90): Nova Cloudflare Source / check-ci / Check CI Config 29.2 min; Pay Cloudflare Source / check-ci / Check CI Config 28.8 min; Codex Plugin Check / check-ci / Check CI Config 25.1 min; Apps Cloudflare Source / check-ci / Check CI Config 23.9 min.
Failed then passed on a later attempt: none. Treat these as flake candidates until the failed assertion is confirmed.

No workflow change; no failed-then-passed job, so no flake fix. scripts/check-docker-web.test.js had 5 failures on main, hidden because default discovery and the disabled docker-setup-check workflow skip it: every new workspace package had to be copied into the retired apps/tanstack-web Dockerfile and mounted as a dev volume in docker-compose.web.yml, and the chat-realtime Dockerfile lagged meet-realtime by 35 manifests. apps/chat-realtime is an active Cloudflare Worker with live CI and its image sits in the production sidecar compose, so its Dockerfile now copies every manifest. test(ci): scope docker web check to active runtimes skips manifest completeness for directories in PAUSED_APP_DIRECTORIES and per-package dev volumes while root dev:web:docker routes to scripts/paused-runtimes.js; a fixture-driven policy test in paused-runtimes.test.js keeps chat, meet and web Dockerfiles strict and proves both checks return on resumption. Result: 5 failing to 0 of 85. Rollback condition: Docker setup or apps/tanstack-web resumes without restoring the root command or PAUSED_APP_DIRECTORIES entry.

## 2026-11-28 | Daily CI sample

Window 2026-11-27T00:33 to 2026-11-28T00:33 UTC, main branch: 1000 workflow runs (730 success, 152 cancelled, 84 skipped, 33 failure, 1 in_progress). Job timing covers 120 sampled runs; execution uses successful jobs only.

| Slowest workflows (wall) | p50 / p90 (n) |
| --- | ---: |
| Rewise Cloudflare Source | 48.3 min / 48.8 min (3) |
| Playground Cloudflare Source | 48.2 min / 50.2 min (2) |
| Contacts Cloudflare Source | 48.1 min / 49.9 min (3) |
| Ai Cloudflare Source | 47.3 min / 47.4 min (3) |
| Chat Cloudflare Source | 47.2 min / 50.3 min (3) |
| Finance Cloudflare Source | 46.8 min / 51.3 min (3) |

| Slowest jobs (execution) | p50 / p90 (n) | queue p90 |
| --- | ---: | ---: |
| Meet Cloudflare / validate | 10.5 min / 11.5 min (4) | 21 s |
| Mail Calendar Tasks builds / calendar-native | 9.6 min / 10.7 min (2) | 67 s |
| Test / Root script tests (24) | 6.1 min / 6.9 min (2) | 5 s |
| Parley Cloudflare / validate | 5.0 min / 5.5 min (2) | 62 s |
| Meet Cloudflare / Accept restored Meet artifact | 4.1 min / 4.1 min (1) | 5 s |
| Workspace Cloudflare Source / native / validate | 4.0 min / 4.0 min (1) | 2.3 min |

Longest queues (p90): Infrastructure Cloudflare Source / check-ci / Check CI Config 29.5 min; Native Calendar Cloudflare / check-ci / Check CI Config 28.9 min; Whiteboards Cloudflare Source / check-ci / Check CI Config 28.5 min; Tools Cloudflare Source / check-ci / Check CI Config 27.6 min.
Failed then passed on a later attempt: none. Treat these as flake candidates until the failed assertion is confirmed.

No workflow or test change, and no failed-then-passed job, so no flake fix. Cloudflare Source wall p50 rose again to 46-48 min (22-24 min on 2026-11-21, 36-38 min on 2026-11-24) while job execution stayed at 2-10 min and 152 of 1000 main runs were cancelled: the time is hosted-pool queue (Check CI Config p90 28-30 min), not execution, and main pushes already supersede in a shared per-workflow group (cancel-in-progress on non-production pushes, 11752b1a92). Further cuts need the affected-gate consumer redesign recorded on 2026-11-20 rather than a daily edit. The 33 main failures (Oxc format, CodeQL base commit, root script tests) were already owned by the CI/e2e lane, so they were not duplicated; recheck them in the next sample before treating any as a flake. Rollback condition: not applicable, nothing changed.

## 2026-11-29 | Daily CI sample

Window 2026-11-28T00:58 to 2026-11-29T00:58 UTC, main branch: 1000 workflow runs (539 success, 313 cancelled, 90 skipped, 58 failure). Job timing covers 120 sampled runs; execution uses successful jobs only.

| Slowest workflows (wall) | p50 / p90 (n) |
| --- | ---: |
| Apps Cloudflare Source | 138.0 min / 158.9 min (7) |
| Test | 135.1 min / 144.8 min (23) |
| Supabase Staging Migration | 133.9 min / 143.1 min (26) |
| Meet Cloudflare | 117.7 min / 119.6 min (9) |
| Learn Cloudflare Source | 117.4 min / 120.6 min (5) |
| mobile | 109.4 min / 124.5 min (4) |

| Slowest jobs (execution) | p50 / p90 (n) | queue p90 |
| --- | ---: | ---: |
| Web E2E report-only / e2e | 20.4 min / 20.5 min (3) | 38.0 min |
| Meet Cloudflare / validate | 11.2 min / 11.2 min (1) | 51.5 min |
| Parley Cloudflare / validate | 5.7 min / 5.7 min (1) | 32.6 min |
| SDK dev channel / publish | 4.4 min / 4.4 min (1) | 46.5 min |
| Contacts Cloudflare Source / native / validate | 4.3 min / 4.7 min (2) | 80.4 min |
| Meet Cloudflare / Accept restored Meet artifact | 4.1 min / 4.1 min (1) | 10.5 min |

Longest queues (p90): Supabase Staging Migration / Migrate staging database 140.9 min; LMS Cloudflare Artifact / check-ci / Check CI Config 86.5 min; Apps Cloudflare Source / check-ci / Check CI Config 86.0 min; Mind Cloudflare Source / native (production) / validate 81.8 min.
Failed then passed on a later attempt: none. Treat these as flake candidates until the failed assertion is confirmed.

Cause: a burst of pushes. The run listing caps at 1000 results, so this 24h window really covers about four hours: 940 push runs for 40 commits, 755 runs created within one hour. Since 7707b126f6 every main push had its own non-cancelling group, so superseded runs stacked on the hosted pool and had to be cancelled by hand. Part of the cancelled count is that manual cleanup. Change (this commit): the 25 pure build-and-test workflows listed before 7707b126f6 supersede on main again and diff from their last green main run; none changed since. Deploy, publish, migration and release runs, Test, Type Check and Oxc keep one run per SHA, and a new test rejects a listed workflow that gains write access, an environment, a provider secret, a caller or a workflow_run consumer. Estimate, not a measurement: those 25 were about a quarter of sampled job-minute demand, and replaying push times bounds the removable share at 8 to 18 percent for 3 to 10 minute runs. This reduces queue pressure and does not by itself prevent starvation; the other per-SHA runs remain. No failed-then-passed job, so no flake fix. Recheck queue p90 after the next burst. Rollback condition: a promotion or release gate needs push evidence from a listed workflow at a superseded SHA that a rerun or release-candidate dispatch cannot supply, or a continuous push stream leaves a listed workflow without a green main run for a working day.

## 2026-12-01 | Daily CI sample

Window 2026-11-30T00:46 to 2026-12-01T00:46 UTC, main branch: 1000 workflow runs (635 success, 181 cancelled, 88 skipped, 83 failure, 10 in_progress, 3 queued). Job timing covers 120 sampled runs; execution uses successful jobs only.

| Slowest workflows (wall) | p50 / p90 (n) |
| --- | ---: |
| mobile | 28.5 min / 39.0 min (4) |
| Apps Cloudflare Source | 25.0 min / 52.8 min (4) |
| Mail Calendar Tasks builds | 23.0 min / 49.0 min (15) |
| Web E2E report-only | 22.4 min / 29.5 min (26) |
| Finance Cloudflare Source | 21.8 min / 27.7 min (7) |
| Learn Cloudflare Source | 21.6 min / 42.0 min (6) |

| Slowest jobs (execution) | p50 / p90 (n) | queue p90 |
| --- | ---: | ---: |
| Web E2E report-only / e2e | 26.2 min / 26.2 min (1) | 9.1 min |
| Mail Calendar Tasks builds / calendar-native | 13.6 min / 13.6 min (1) | 3.7 min |
| CodeQL Manual Fallback / Analyze (javascript-typescript) | 10.0 min / 12.5 min (2) | 5.2 min |
| Parley Cloudflare / validate | 5.3 min / 6.0 min (3) | 62 s |
| Mail Calendar Tasks builds / build (web) | 5.0 min / 5.0 min (1) | 5.6 min |
| Infrastructure Cloudflare Source / native / validate | 4.8 min / 5.0 min (2) | 6.6 min |

Longest queues (p90): Workspace Cloudflare Source / check-ci / Check CI Config 33.6 min; Sheets Cloudflare Source / check-ci / Check CI Config 30.5 min; Apps Cloudflare Source / check-ci / Check CI Config 30.4 min; Learn Cloudflare Source / check-ci / Check CI Config 28.2 min.
Failed then passed on a later attempt: none. Treat these as flake candidates until the failed assertion is confirmed.

No failed-then-passed job, so no flake fix. Infrastructure Cloudflare Source was red on four consecutive main SHAs at 'Reject unregistered App Router routes and pages': the admin credits page (780bc2b2d8) landed without regenerating the start-bridge page registry. fix(admin): register the credits page in the bridge page registry (2f733a87ec) adds the one generated entry; the codegen check moves from stale to current, and root-script and Oxc fleet shards plus 15 codegen tests pass. App build and Worker runtime contracts are left to hosted CI, so this does not prove the workflow green. Local changed checks did not stop the stale registry from landing; run the codegen check after adding a page. Rewise Cloudflare Source runtime contracts also stay red: the root now redirects to /mira while the contract still expects /login. That belongs to the Rewise rename owner and was not changed. Rollback condition: the credits page is removed or deliberately excluded from the admin Worker, in which case regenerate the registry.

## 2026-12-17 | Daily CI sample

Window 2026-12-16T00:36 to 2026-12-17T00:36 UTC, main branch: 1000 workflow runs (600 success, 161 skipped, 99 cancelled, 48 failure, 43 queued, 36 pending, 13 in_progress). Job timing covers 120 sampled runs; execution uses successful jobs only.

| Slowest workflows (wall) | p50 / p90 (n) |
| --- | ---: |
| Apps Cloudflare Source | 36.5 min / 47.7 min (5) |
| mobile | 36.2 min / 36.2 min (1) |
| Test | 32.8 min / 47.1 min (17) |
| Slides Cloudflare Source | 31.8 min / 44.0 min (5) |
| Learn Cloudflare Source | 31.8 min / 44.6 min (7) |
| Rewise Cloudflare Source | 30.9 min / 56.3 min (8) |

| Slowest jobs (execution) | p50 / p90 (n) | queue p90 |
| --- | ---: | ---: |
| Test / Unit test shard (1) | 14.6 min / 14.6 min (1) | 3.9 min |
| Meet Cloudflare / validate | 14.6 min / 15.5 min (3) | 70 s |
| Test / Unit test shard (2) | 12.4 min / 14.3 min (2) | 7.0 min |
| Mail Calendar Tasks builds / calendar-native | 10.8 min / 10.8 min (1) | 4.0 min |
| TypeScript Type Check / Type Check | 9.6 min / 10.8 min (6) | 66 s |
| Test / Unit test shard (0) | 8.9 min / 9.4 min (2) | 4.6 min |

Longest queues (p90): Supabase Production Migration / Migrate production database 77.5 min; mobile / check-ci / Check CI Config 22.1 min; Worlds Cloudflare / check-ci / Check CI Config 21.4 min; Mail Calendar Tasks builds / check-ci / Check CI Config 21.1 min.
Failed then passed on a later attempt: none. Treat these as flake candidates until the failed assertion is confirmed.

No change this run; what was checked. The one failed-then-passed job, Serving Workers Production plan (run 49912060388), failed with an admission refusal ("Security Checks must pass on the source SHA" from requireAppReleaseCi) because Security Checks had not finished on that SHA, then passed on attempt 2 once it had. That is the release gate working, not a flaky test, so there is no assertion to fix and no quarantine. The longest queues are again Check CI Config jobs (p90 21 to 28 min), but a sample of 5 shows the job itself runs 11 to 14 s: the wait is hosted-runner saturation, not the job. One main push (6c1fe7cf58, whose head commit touched only docs-app files; the push may have carried more commits) started about 70 workflows, most of them Cloudflare Source and database-contract workflows, so demand per push rather than job length plausibly drives the queue (not isolated here). Per-SHA Test and Oxc concurrency has an active owner and was left alone. The slowest executing job, Mail Calendar Tasks builds / calendar-native, runs its four test and check steps in series for 645 to 726 s (Web tests 251 to 283 s, shared Tasks tests 116 to 120 s, native check 148 to 168 s); splitting it would add roughly 1 min of checkout and Bun setup per piece and more runner demand while the pool is saturated, so it was not split. Next look: per-workflow path-filter hit rate per push, and a matched-source before/after once the per-SHA concurrency change lands. Rollback condition: none, measurement only.
