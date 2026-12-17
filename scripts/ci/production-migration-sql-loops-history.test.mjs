// Applied migrations that hold a PL/pgSQL loop changing the rows its query
// returns, for the production migration guard: those that ran one as they
// applied, and those that only stored one in a routine. Also those that ran
// a routine the guard cannot prove safe. Each is read as if it were pending.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { earlierRoutines } from './production-migration-sql-callees.mjs';
import {
  classifyPending,
  MIGRATIONS_DIR,
} from './production-migration-sql-guard.mjs';

// A task number backfill, stock and revenue backfills through a routine each
// file makes, a rename of project ticket keys, and an expiry of live sessions
// through a routine.
const RAN = [
  '20251115120715_add_task_ticket_identifiers',
  '20260720094752_inventory_checkout_stock_consumption',
  '20260801193000_inventory_bundle_revenue_cash_checkout',
  '20261104213058_project_ticket_key_board_prefixes',
  '20261207035000_meter_unreported_mira_live_time',
];
const STORED = [
  '20250723180000_fix_update_many_tasks_types',
  '20251005000001_add_finance_budgets',
  '20251005000003_add_recurring_transactions',
  '20251010032140_add_task_sort_key_normalization_cron',
  '20251015090000_fix_normalize_task_sort_keys_for_timestamp_fields',
  '20251108200008_setup_notification_batch_cron',
  '20260227193000_adjust_ai_credit_rpc',
  '20260520235500_add_mind_status_and_private_rpcs',
  '20260531194551_move_ai_gateway_models_private',
  '20260602190339_harden_mind_ai_patch_board_scope',
  '20260727081221_ai_studio_metering',
  '20260727203000_external_app_unmetered_ai_usage',
  '20260729012450_inventory_finance_reconciliation',
  '20260911100000_periodic_report_approval_delivery',
  '20260923100000_mail_received_push',
  '20260930181900_inventory_priced_edit_transactions',
  '20261003101500_inventory_merge_historical_restore',
  '20261004171701_personal_banner_lifecycle',
  '20261011002103_external_project_storage_analytics_cache',
  '20261011002105_tutoring_absence_credit_identity',
  '20261012140000_mail_inbound_notification_admission',
  '20261118121000_workspace_usage_reservations',
  '20261120033500_meet_attendance_fence_generation',
  '20261120073913_meet_attendance_cloudflare_retention',
  '20261120092500_meet_attendance_erasure_rooms',
  '20261120095800_meet_attendance_erasure_hardening',
  '20261120102500_meet_attendance_erasure_acl',
  '20261120134914_finance_bill_split_reminders',
  '20261121100749_task_recurrence_guards',
  '20261121105801_send_push_batches_immediately',
  '20261121111438_task_recurrence_scheduler_commit',
  '20261121111447_harden_push_function_acls',
  '20261121111920_observability_slo_alerts',
  '20261121124400_fleet_dry_run_consumer',
  '20261121184500_ai_chat_credit_exactly_once',
  '20261124064500_live_reservation_draws_credit_packs',
  '20261124064600_credit_pack_hold_consistency',
  '20261124064700_credit_pack_grant_keyed_holds',
  '20261125030100_manage_feature_flags_permission',
  '20261201020000_settle_meet_attendee_receipts_before_expiry',
  '20261201134900_settle_private_mira_usage_before_expiry',
  '20261211000100_email_blacklist_appeals',
];

// Role, membership and Office role cleanups through a routine each file makes,
// a policy that calls a routine only a later file makes, and constraints that
// call one earlier files make in a way the guard cannot read.
const UNPROVEN = [
  ['20250518033608_add_role_migration_cleanup', /: stored-delete \(/u],
  ['20260923110000_mail_thread_snooze_mute', /, which no migration defines$/u],
  [
    '20261121134400_task_fleet_strict_field_constraints',
    /: runs public\.strict_\w+_limit, which .* in a way the guard cannot read$/u,
  ],
  ['20261204020543_personal_workspace_access_boundary', /: stored-delete \(/u],
  ['20261217030000_office_item_roles_follow_membership', /: stored-delete \(/u],
];

const root = fileURLToPath(new URL('../../', import.meta.url));
const paths = readdirSync(`${root}${MIGRATIONS_DIR}`)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => `${MIGRATIONS_DIR}/${name}`);
const read = (path) => readFileSync(`${root}${path}`, 'utf8');
let sources;
// The guard's result for migration `name` alone, after those before it.
function classify(name) {
  const path = `${MIGRATIONS_DIR}/${name}.sql`;
  const earlier = earlierRoutines(() => {
    sources ??= paths.map((item) => ({ path: item, source: read(item) }));
    return sources.filter((item) => item.path < path);
  });
  const entry = { status: 'A', mode: '100644', path };
  return classifyPending([entry], read, earlier).refusals;
}

for (const name of RAN)
  test(`a migration that ran such a loop refuses: ${name}`, () => {
    const refusals = classify(name);
    assert.ok(refusals.length > 0);
    for (const refusal of refusals) assert.match(refusal, /: loop-update \(/u);
  });

for (const [name, expected] of UNPROVEN)
  test(`a migration that ran a routine not proven safe refuses: ${name}`, () => {
    const refusals = classify(name);
    assert.ok(refusals.length > 0);
    for (const refusal of refusals) assert.match(refusal, expected);
  });

for (const name of STORED)
  test(`a migration that only stored such a loop admits: ${name}`, () => {
    assert.deepEqual(classify(name), []);
  });
