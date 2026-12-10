import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';

export const CF_SCRIPT_CONFLICT_MODULE =
  'secrets-file-description-Dfpi3ii8.mjs';
const REVIEWED_SHA256 =
  'eb70e02fc6b1c93ba14ba6a6b8ff584232bf626ab75ed98189a596936a10236d';
const SCRIPT_API_CONFIRM =
  '!await o(`Would you like to continue?`)))return{workerTag:s,tags:c,workerExists:l,aborted:!0}}catch';
const MEET_VERSION_CONFIRM =
  '!(a===`tuturuuu-meet`&&e.command===`versions upload`)&&' +
  SCRIPT_API_CONFIRM;

export function reviewedScriptApiOverride(source) {
  assert.equal(
    createHash('sha256').update(source).digest('hex'),
    REVIEWED_SHA256,
    'cf Script API override requires the reviewed cf 1.0.0 module'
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
