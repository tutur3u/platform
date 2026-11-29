import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSafeStateWrite } from '../src/state-root';

process.env.VITEST = 'true';

let base = realpathSync(tmpdir());
try {
  assertSafeStateWrite(base);
} catch {
  // TMPDIR can point inside the operator's home.
  base = realpathSync('/tmp');
  assertSafeStateWrite(base);
}

process.env.AGENT_QUOTA_STATE_ROOT = mkdtempSync(
  join(base, 'agent-quota-vitest-')
);
