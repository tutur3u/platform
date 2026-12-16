import { CI_OBJECT } from './ci-registry';
import { DeployEnvironment } from './environment-object';
import { verifyProductionMainReachability } from './github-reachability';
import { handle } from './http';
import { MAIN_FOLLOW_OBJECT } from './main-follow-types';
import { githubKeySource } from './oidc';

export { DeployEnvironment };

type Env = {
  DEPLOY_COORDINATOR_ENABLED?: string;
  DEPLOY_COORDINATOR_CI_ENABLED?: string;
  DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED?: string;
  DEPLOY_COORDINATOR_UPSKII_ENABLED?: string;
  DEPLOY_COORDINATOR_OIDC_AUDIENCE: string;
  DEPLOY_COORDINATOR_REPOSITORY_ID: string;
  DEPLOY_COORDINATOR_OPERATOR_TOKEN?: string;
  // Accept-only rotation slot: verifies operator requests during zero-downtime
  // rotation without being declared as a required deploy binding.
  DEPLOY_COORDINATOR_OPERATOR_TOKEN_NEXT?: string;
  DEPLOY_COORDINATOR_SATELLITE_CF_ACCOUNT_ID?: string;
  DEPLOY_COORDINATOR_SATELLITE_CF_READ_TOKEN?: string;
  DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN?: string;
  DEPLOY_ENVIRONMENTS: DurableObjectNamespace<DeployEnvironment>;
};

// Shared per isolate: GitHub's signing keys change rarely.
const keys = githubKeySource(async (url) => {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(5_000),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`JWKS fetch failed: ${response.status}`);
  return response.json();
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const mfStub = () =>
        env.DEPLOY_ENVIRONMENTS.get(
          env.DEPLOY_ENVIRONMENTS.idFromName(MAIN_FOLLOW_OBJECT)
        );
      return await handle(request, {
        enabled: env.DEPLOY_COORDINATOR_ENABLED === 'true',
        ciEnabled: env.DEPLOY_COORDINATOR_CI_ENABLED === 'true',
        mainFollowEnabled:
          env.DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED === 'true',
        upskiiEnabled: env.DEPLOY_COORDINATOR_UPSKII_ENABLED === 'true',
        audience: env.DEPLOY_COORDINATOR_OIDC_AUDIENCE,
        repositoryId: env.DEPLOY_COORDINATOR_REPOSITORY_ID,
        satelliteReadback: {
          account: env.DEPLOY_COORDINATOR_SATELLITE_CF_ACCOUNT_ID,
          token: env.DEPLOY_COORDINATOR_SATELLITE_CF_READ_TOKEN,
          shortenerToken: env.DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN,
        },
        operatorToken: env.DEPLOY_COORDINATOR_OPERATOR_TOKEN,
        operatorTokenNext: env.DEPLOY_COORDINATOR_OPERATOR_TOKEN_NEXT,
        keys,
        now: Date.now,
        call: async (name, context, operation) =>
          env.DEPLOY_ENVIRONMENTS.get(
            env.DEPLOY_ENVIRONMENTS.idFromName(name)
          ).call(context, operation),
        ciCall: async (operation) =>
          env.DEPLOY_ENVIRONMENTS.get(
            env.DEPLOY_ENVIRONMENTS.idFromName(CI_OBJECT)
          ).ci(operation),
        mainFollowCall: async (operation) => mfStub().mainFollow(operation),
        mainFollowSchedule: async (at) => mfStub().mainFollowSchedule(at),
        verifyMainReachability: (args) =>
          verifyProductionMainReachability(args),
      });
    } catch (caught) {
      console.error('Deploy coordinator request failed', caught);
      return Response.json(
        { error: 'INTERNAL', message: 'Internal error' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  },
};
