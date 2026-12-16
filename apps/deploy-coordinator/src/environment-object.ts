import { DurableObject } from 'cloudflare:workers';
import { type CiOperation, runCiOperation } from './ci-registry';
import { SqlCiStore } from './ci-store';
import {
  type CallContext,
  type Operation,
  runOperation,
} from './environment-service';
import { computeNextAlarmAt, runMainFollowOperation } from './main-follow-core';
import { SqlMainFollowStore } from './main-follow-store';
import type {
  MainFollowOperation,
  MainFollowStatus,
} from './main-follow-types';
import { SqlEnvironmentStore } from './sql-store';

// One object per catalog project environment, named `${project}:${env}`,
// plus the main-branch CI registry (`ci:main`) and main-follow queue
// (`main-follow:main`). Each store creates its tables on first use, so an
// object holds only the tables it serves. All RPCs run synchronously against
// SQLite with zero outbound I/O, so requests never interleave and idle objects
// hibernate cleanly.
export class DeployEnvironment extends DurableObject<{
  DEPLOY_COORDINATOR_ENABLED?: string;
  DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED?: string;
}> {
  #store: SqlEnvironmentStore | undefined;
  #ciStore: SqlCiStore | undefined;
  #mfStore: SqlMainFollowStore | undefined;

  call(context: CallContext, operation: Operation) {
    this.#store ??= new SqlEnvironmentStore(this.ctx.storage.sql);
    return runOperation(
      this.#store,
      (work) => this.ctx.storage.transactionSync(work),
      context,
      operation,
      Date.now(),
      () => crypto.randomUUID()
    );
  }

  ci(operation: CiOperation) {
    this.#ciStore ??= new SqlCiStore(this.ctx.storage.sql);
    return runCiOperation(
      this.#ciStore,
      (work) => this.ctx.storage.transactionSync(work),
      operation,
      Date.now()
    );
  }

  mainFollow(operation: MainFollowOperation) {
    this.#mfStore ??= new SqlMainFollowStore(this.ctx.storage.sql);
    return runMainFollowOperation(
      this.#mfStore,
      (work) => this.ctx.storage.transactionSync(work),
      operation,
      Date.now()
    );
  }

  async mainFollowSchedule(at: number | null) {
    if (at === null) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const current = await this.ctx.storage.getAlarm();
    if (current === null || at < current) {
      await this.ctx.storage.setAlarm(at);
    }
  }

  // Idempotent slow fallback alarm (10m) for `main-follow:main`: gated on the
  // kill-switch flags (MED-5) so turning the flag off immediately stops alarms.
  override async alarm() {
    if (
      this.env?.DEPLOY_COORDINATOR_ENABLED !== 'true' ||
      this.env?.DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED !== 'true'
    ) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    this.#mfStore ??= new SqlMainFollowStore(this.ctx.storage.sql);
    const now = Date.now();
    runMainFollowOperation(
      this.#mfStore,
      (work) => this.ctx.storage.transactionSync(work),
      { op: 'settleTimeouts' },
      now
    );
    const st = runMainFollowOperation(
      this.#mfStore,
      (work) => this.ctx.storage.transactionSync(work),
      { op: 'status' },
      now
    );
    if (!st.ok) return;
    const val = st.value as MainFollowStatus;
    const next = computeNextAlarmAt(val.meta, val.apps, now);
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }
}
