import { isSatelliteProduction } from './projects';
import type { Deployment, SatelliteRecoveryProof } from './types';
import { fetchWithoutRedirect } from './no-redirect-fetch';

const providerId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const satelliteSlug = /^[a-z0-9][a-z0-9-]{0,31}$/u;

export const SHORTENER_CF_ACCOUNT_ID = 'cd77f63702c0be69f64eef36e02563a3';

export const BUILD_INFO_ORIGINS: Readonly<Record<string, string>> = {
  'docs-app': 'https://tuturuuu.com/docs',
  external: 'https://tuturuuu.com/external',
  marketing: 'https://marketing.tuturuuu.com',
  rewise: 'https://rewise.tuturuuu.com',
  sheets: 'https://tuturuuu.com/sheets',
  shortener: 'https://ttr.gg',
  slides: 'https://tuturuuu.com/slides',
  storefront: 'https://store.tuturuuu.com',
  workspace: 'https://workspace.tuturuuu.com',
};

export async function verifySatelliteReadback({
  app,
  account,
  token,
  shortenerToken,
  deployment,
  providerDeploymentId,
  outcome,
  fetcher = fetch,
}: {
  app: string;
  account?: string;
  token?: string;
  shortenerToken?: string;
  deployment: Deployment;
  providerDeploymentId: string;
  outcome: 'succeeded' | 'failed';
  fetcher?: typeof fetch;
}): Promise<SatelliteRecoveryProof | undefined> {
  const targetAccount = app === 'shortener' ? SHORTENER_CF_ACCOUNT_ID : account;
  const targetToken = app === 'shortener' ? shortenerToken : token;
  if (
    !targetToken ||
    !/^[a-f0-9]{32}$/u.test(targetAccount ?? '') ||
    !satelliteSlug.test(app) ||
    !isSatelliteProduction(app, 'production') ||
    !providerId.test(providerDeploymentId) ||
    deployment.status !== 'unknown'
  )
    return;
  const base = `https://api.cloudflare.com/client/v4/accounts/${targetAccount}/workers/scripts/tuturuuu-${app}`;
  const read = async (path: string) => {
    const response = await fetchWithoutRedirect(fetcher, base + path, {
      headers: { authorization: `Bearer ${targetToken}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response?.ok) return;
    const payload = (await response.json()) as {
      success?: boolean;
      result?: unknown;
    };
    return payload.success ? payload.result : undefined;
  };
  try {
    type Assignment = {
      id: string;
      created_on: string;
      versions: { version_id: string; percentage: number }[];
    };
    const current = async () => {
      const data = (await read('/deployments')) as
        | { deployments?: Assignment[] }
        | undefined;
      return data?.deployments?.sort((a, b) =>
        b.created_on.localeCompare(a.created_on)
      )[0];
    };
    const active = await current();
    if (active?.id !== providerDeploymentId || active.versions.length !== 1)
      return;
    const [{ version_id: versionId, percentage }] = active.versions;
    if (percentage !== 100 || !providerId.test(versionId)) return;
    const version = (await read(`/versions/${versionId}`)) as
      | {
          id?: string;
          annotations?: Record<string, string>;
        }
      | undefined;
    if (version?.id !== versionId) return;
    const servesCandidate = version.annotations?.['workers/message']
      ?.split(/\s+/u)
      .includes(deployment.sha);
    if (
      outcome === 'succeeded'
        ? !servesCandidate
        : versionId !== deployment.satelliteWrites?.[0]?.baselineVersion
    )
      return;
    if (outcome === 'succeeded') {
      const origin = BUILD_INFO_ORIGINS[app] ?? `https://${app}.tuturuuu.com`;
      const info = await fetchWithoutRedirect(
        fetcher,
        `${origin}/api/build-info`,
        { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
      );
      if (!info?.ok) return;
      const build = (await info.json()) as {
        commitHash?: string;
        commit?: string;
      };
      if ((build.commitHash ?? build.commit) !== deployment.sha) return;
    }
    const confirmed = await current();
    if (
      confirmed?.id !== active.id ||
      confirmed.versions.length !== 1 ||
      confirmed.versions[0].version_id !== versionId ||
      confirmed.versions[0].percentage !== 100
    )
      return;
    return { providerDeploymentId, versionId };
  } catch {
    return;
  }
}
