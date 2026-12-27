# NEO League S3 — GitHub Project Board (draft)

Status: **draft, not created yet**. Tracks the work in [`PLAN.md`](PLAN.md).
The board follows the plan; it adds no process of its own.

## Shape

- **Project:** `NEO League S3 Platform`, org project in `rmit-nct`, linked to
  `rmit-nct/hub`.
- **Items:** issues and PRs in `rmit-nct/hub` labelled `neo-league` (label
  already exists).
- **One issue = one feature slice** that goes through the per-feature workflow
  once (Feature Map entry → tests → gates → PR with Evidence Report). The
  issue body lists the requirement IDs it covers, e.g. `R1.team.cap-40`.
- **Phases = repo milestones** with the plan's end dates, so the board needs no
  Phase field and the Roadmap view gets dates for free.
- **Owners = assignees** (Dũng / Đạt / Phúc, split as in the proposal).

## Fields

| Field | Type | Values |
|---|---|---|
| Status | single select (built-in) | Backlog · Spec · Approved · In progress · In review · Owner verify · Done |
| Module | single select | identity · teams · matching · attendance · event-control · submissions · judging · scoring · leaderboard · audit · exports · notifications · harness |
| Priority | single select | P0 critical path · P1 · P2 |
| Milestone | built-in | Phase 0 … Phase 7 |

Status maps one to one onto `PLAN.md` → *Workflow per feature*:

| Status | Meaning | Who moves it |
|---|---|---|
| Spec | Feature Map entry written, `status: draft` | contributor |
| Approved | Owner set the requirement to `status: approved` | **owner** |
| In progress | Tagged tests red → implementing | contributor |
| In review | PR open, gates + CI + independent review | contributor |
| Owner verify | Evidence Report and preview posted | contributor |
| Done | Owner verified, PR merged into `feat/neo-league-s3-platform` | **owner** |

## Milestones

| Milestone | Due |
|---|---|
| Phase 0 — Harness | 19 Dec 2026 |
| Phase 1 — Spec | 20 Dec 2026 |
| Phase 2 — Registration (live 4 Jan) | 2 Jan 2027 |
| Phase 3 — Hackathon core (midpoint) | 31 Jan 2027 |
| Phase 4 — Polish | 25 Feb 2027 |
| Phase 5 — Test | 10 Mar 2027 |
| Phase 6 — Dry run & event | 13 Mar 2027 |
| Phase 7 — Wrap-up | 31 Mar 2027 |

## Views

1. **Board** — columns by Status, swimlanes by Assignee.
2. **Roadmap** — grouped by Milestone, dated by milestone due date.
3. **By module** — table grouped by Module.
4. **Owner queue** — filter `status:Spec,"Owner verify"`; what waits on the
   project owner.
5. **My work** — filter `assignee:@me -status:Done`.

## Automations (built-in workflows)

- Auto-add: issues and PRs in `rmit-nct/hub` matching `label:neo-league`.
- Item added → Backlog. Item reopened → In progress.
- PR merged / issue closed → Done.

## Seed issues

**Phase 0 — Harness** (done, add and close): quality gates + self-test · CI
gates on PRs · agent rules, skills, hooks · implementation plan + Feature Map
format.

**Phase 1 — Spec** (P0): data model for identity + teams · team state machine
· RLS matrix · Feature Map for R1–R2.

**Phase 2 — Registration** (P0, critical path): identity + teams migrations ·
Google auth · onboarding · create / join team · team caps + lock · commitment /
withdraw · Team Finder · production smoke test (4 Jan).

**Phase 3 — Hackathon core**: event-control · submissions + validity checks ·
judging · scoring SQL · QR check-in · Hackathon Day simulation (fake clock) ·
Playwright E2E.

**Phase 4 — Polish**: matching (run 26 Feb) · Hallway Display + Freeze/Reveal ·
admin controls · alerts · one-time codes · reminder emails.

**Phase 5 — Test**: k6 load (200 users) · security review · full-day
simulation · RMIT Wi-Fi / WebSocket fallback check.

**Phase 6–7**: rehearsal · operator guide · judge guide · README · demo video ·
data-deletion script (due 8 Aug 2027).

**Risks** (label `risk`, one issue each, from `PLAN.md` → Risks): visual
direction vs 4 Jan · Google OAuth production credentials by ~30 Dec (admin) ·
Team Finder fallback needs organizer agreement · rubric final 20 Feb (stored
as configuration).

Phase 3+ issues start coarse and are split into slices when their phase
begins, after their Feature Map entries exist.

## Setup

Needs a token with the `project` scope and org permission to create projects:

```sh
gh auth refresh -s project
gh project create --owner rmit-nct --title "NEO League S3 Platform"
gh project link <number> --owner rmit-nct --repo rmit-nct/hub
gh project field-create <number> --owner rmit-nct --name Module \
  --data-type SINGLE_SELECT --single-select-options "identity,teams,..."
gh api repos/rmit-nct/hub/milestones -f title="Phase 0 — Harness" \
  -f due_on=2026-12-19T23:59:59Z
```

Status options, views and built-in workflows are set in the GitHub UI (the
CLI cannot create views or workflows).
