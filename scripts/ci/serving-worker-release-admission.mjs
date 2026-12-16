import { execFileSync } from 'node:child_process';
import {
  requireAppReleaseCi,
  requireMainDispatchPin,
  writeMainHeadOutput,
} from './independent-release-ci.mjs';
import { executeGatedPublisher } from './satellite-upload-gate.mjs';
import { appConfig } from './serving-workers-apps.mjs';

export function admitServingRelease(env, app, source) {
  if (env.INDEPENDENT_RELEASE !== 'true') {
    if (env.REQUESTED_SHA) throw new Error('source_sha requires release=true');
    return;
  }
  appConfig(app);
  if (env.SUPERSEDE || env.REHEARSE !== 'false')
    throw new Error('Independent release requires one app in publish mode');
  const { mainHead } = requireMainDispatchPin(
    env,
    env.REQUESTED_SHA,
    undefined,
    {
      expectedScope: app,
    }
  );
  writeMainHeadOutput(mainHead, env.GITHUB_OUTPUT);
  if (source !== env.REQUESTED_SHA)
    throw new Error('Serving Worker SHA differs from the admitted source');
  requireAppReleaseCi({ appDir: `apps/${app}`, source });
}

export function servingReleaseFences(env, source) {
  if (env.INDEPENDENT_RELEASE !== 'true') return {};
  const coordinatorEnv = { ...env };
  delete coordinatorEnv.CLOUDFLARE_API_TOKEN;
  const checkLease = (recovery = false) => {
    if (env.DEPLOY_COORDINATOR_MODE !== 'enforce')
      throw new Error('Independent release requires an enforced lease');
    execFileSync(
      process.execPath,
      ['scripts/ci/deploy-coordinator-client.mjs', 'check'],
      {
        env: recovery
          ? { ...coordinatorEnv, DC_RECOVERY: 'true' }
          : coordinatorEnv,
        timeout: 30_000,
        stdio: 'inherit',
      }
    );
  };
  const checkAdmission = () => {
    requireMainDispatchPin(env, source, undefined, {
      expectedScope: env.APP,
    });
    checkLease(false);
  };
  const { worker } = appConfig(env.APP);
  return {
    guardPublisherWrites: true,
    checkAdmission,
    uploadGate: async (args, { verifyDeployment }) => {
      const output = await executeGatedPublisher(
        process.execPath,
        ['scripts/ci/void-cf-publisher.mjs', ...args],
        env,
        {
          account: env.CLOUDFLARE_ACCOUNT_ID,
          worker,
          token: env.CLOUDFLARE_API_TOKEN,
          verifyDeployment,
          reserve: () => checkLease(false),
          revalidate: checkAdmission,
        }
      );
      return JSON.parse(output.trim().split('\n').at(-1));
    },
    checkRecovery: () => checkLease(true),
  };
}
