import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';

export const CF_SCRIPT_CONFLICT_MODULE = 'containers-CcZHRM9g.mjs';
const REVIEWED_SHA256 =
  '7707903b9386e2634a8097a3e4476b49533a49b30fb0aa1ce98becd6cb59cb42';
const SCRIPT_API_CONFIRM =
  '!await a(`Would you like to continue?`)))return{workerTag:o,tags:s,workerExists:c,aborted:!0}}catch';
const MEET_VERSION_CONFIRM =
  '!(i===`tuturuuu-meet`&&e.command===`versions upload`)&&' +
  SCRIPT_API_CONFIRM;

export function reviewedScriptApiOverride(source) {
  assert.equal(
    createHash('sha256').update(source).digest('hex'),
    REVIEWED_SHA256,
    'cf Script API override requires the reviewed cf 1.0.0-beta.20 module'
  );
  assert.ok(
    source.includes(SCRIPT_API_CONFIRM),
    'missing Script API confirmation'
  );
  return source.replace(SCRIPT_API_CONFIRM, MEET_VERSION_CONFIRM);
}

// This preload is passed only to the version creation subprocess, alongside
// the absolute URL of the exact module in the selected cf installation.
const target = process.env.MEET_CF_SCRIPT_CONFLICT_MODULE;
if (target) {
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (url !== target) return result;
      return {
        ...result,
        source: reviewedScriptApiOverride(
          Buffer.from(result.source).toString()
        ),
      };
    },
  });
}
