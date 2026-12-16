/**
 * Provision the versioned workspace catalog (20261126-v2) in Polar.
 *
 *   bun scripts/polar-catalog-v2.ts --organization <id> --out <dir> [--apply|--publish]
 *     Without --approve-plan this is read-only for every mode: it reads
 *     products, legacy subscription counts and webhook shape, prints the mode-specific plan
 *     and its sha256, writes preread-<mode>.json (0600) and stops.
 *   ... --apply --approve-plan <sha256>
 *     Creates only the planned missing products (private), reads each back and
 *     writes bindings.json. Refuses if the recomputed plan hash differs.
 *   ... --publish --approve-plan <sha256>
 *     Sets exactly the bound products public, only when this checkout's active
 *     bound catalog matches every product and price id and the production pay
 *     and web builds already contain this checkout's HEAD.
 *
 * Never edits, archives or deletes legacy products, subscriptions or customers.
 * POLAR_ACCESS_TOKEN is read from the environment and never printed.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Product } from '@tuturuuu/payment/polar';
import { createPolarClient } from '../packages/payment/src/polar/server';
import legacyCatalog from '../packages/payment-core/src/approved-workspace-prices.json';
import {
  assertPublishMatchesBoundCatalog,
  catalogV2Binding,
  planCatalogV2Provision,
} from '../packages/payment-core/src/catalog-v2-provision';
import { PRODUCTION_CATALOG_WEBHOOK_URL } from '../packages/payment-core/src/catalog-webhook';
import {
  activeWorkspaceCatalog,
  WORKSPACE_CATALOG_VERSION,
} from '../packages/payment-core/src/workspace-catalog';

// Apps whose production build must contain this checkout's bound catalog
// before publishing: pay projects product webhooks, web serves public prices.
const DEPLOYED_BUILD_INFO = [
  'https://pay.tuturuuu.com/api/build-info',
  'https://tuturuuu.com/api/build-info',
];

async function assertDeployedContainsHead() {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  for (const url of DEPLOYED_BUILD_INFO) {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    const body: unknown = await response.json().catch(() => null);
    const commit =
      body && typeof body === 'object' && 'commitHash' in body
        ? body.commitHash
        : null;
    if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit))
      throw new Error(`No deployed commit at ${url}; nothing published`);
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', head, commit], {
        stdio: 'ignore',
      });
    } catch {
      throw new Error(
        `${url} serves ${commit.slice(0, 12)}, which does not contain this checkout; nothing published`
      );
    }
  }
}

async function writePrivate(path: string, value: unknown) {
  await writeFile(path, JSON.stringify(value, null, 2), { mode: 0o600 });
  await chmod(path, 0o600);
}

const option = (name: string) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const sha256 = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function main() {
  const organizationId = option('--organization');
  const out = option('--out');
  if (!organizationId || !out)
    throw new Error(
      'Provide --organization and --out. Dry-run is the default.'
    );
  if (!process.env.POLAR_ACCESS_TOKEN)
    throw new Error('POLAR_ACCESS_TOKEN is required');
  const apply = process.argv.includes('--apply');
  const publish = process.argv.includes('--publish');
  if (apply && publish) throw new Error('Choose one of --apply or --publish');

  const polar = createPolarClient({ environment: 'production' });
  const byId = new Map<string, Product>();
  for (const isArchived of [false, true])
    for await (const page of await polar.products.list({
      organizationId,
      isArchived,
      limit: 100,
    }))
      for (const product of page.result.items) byId.set(product.id, product);
  const products = [...byId.values()];

  // Counts only: no customer identifiers leave this process.
  const legacySubscriptions: Record<string, Record<string, number>> = {};
  for (const [key, productId] of Object.entries(legacyCatalog.productIds)) {
    const count = async (filter: { cancelAtPeriodEnd?: boolean }) =>
      (
        await polar.subscriptions.list({
          organizationId,
          productId,
          active: true,
          limit: 1,
          ...filter,
        })
      ).result.pagination.totalCount;
    legacySubscriptions[key] = {
      active: await count({}),
      activeCancelingAtPeriodEnd: await count({ cancelAtPeriodEnd: true }),
    };
  }
  // Webhook shape only; endpoint secrets are never read into the output.
  const endpoints = [];
  for await (const page of await polar.webhooks.listWebhookEndpoints({
    organizationId,
    limit: 100,
  }))
    endpoints.push(...page.result.items);
  const catalogEndpoints = endpoints.filter(
    (endpoint) => endpoint.url === PRODUCTION_CATALOG_WEBHOOK_URL
  );
  const webhook = {
    endpointsInOrganization: endpoints.length,
    catalogEndpoints: catalogEndpoints.map((endpoint) => ({
      enabled: endpoint.enabled,
      format: endpoint.format,
      events: [
        'product.created',
        'product.updated',
        'subscription.updated',
      ].filter((event) => (endpoint.events as string[]).includes(event)),
    })),
  };
  const legacyProducts = Object.entries(legacyCatalog.productIds).map(
    ([key, id]) => {
      const product = products.find((item) => item.id === id);
      return {
        key,
        id,
        found: Boolean(product),
        archived: product?.isArchived ?? null,
        visibility: product?.visibility ?? null,
        modifiedAt: product?.modifiedAt ?? null,
      };
    }
  );

  const mode = apply ? 'apply' : publish ? 'publish' : 'preview';
  const plan = {
    mode,
    catalogVersion: WORKSPACE_CATALOG_VERSION,
    organizationId,
    actions: planCatalogV2Provision(products, organizationId),
  };
  const planHash = sha256(plan);
  await mkdir(out, { recursive: true, mode: 0o700 });
  await chmod(out, 0o700);
  await writePrivate(join(out, `preread-${mode}.json`), {
    planHash,
    plan,
    legacyProducts,
    legacySubscriptions,
    webhook,
  });
  console.log(
    JSON.stringify(
      {
        mode,
        planHash,
        productsInOrganization: products.length,
        actions: plan.actions.map((action) => ({
          kind: action.kind,
          key: action.key,
          ...(action.kind === 'create'
            ? {
                name: action.payload.name,
                visibility: action.payload.visibility,
                prices: action.payload.prices.map((price) => ({
                  currency: price.priceCurrency,
                  perSeat: price.seatTiers.tiers[0]!.pricePerSeat,
                })),
              }
            : action.kind === 'retain'
              ? {
                  productId: action.productId,
                  priceId: action.priceId,
                  vndPriceId: action.vndPriceId,
                  visibility: action.visibility,
                }
              : { reason: action.reason }),
        })),
        legacyProducts,
        legacySubscriptions,
        webhook,
      },
      null,
      2
    )
  );
  if (!apply && !publish) return;
  if (option('--approve-plan') !== planHash)
    throw new Error('Exact reviewed plan hash is required; no changes applied');
  if (plan.actions.some((action) => action.kind === 'hold'))
    throw new Error('Plan has held slots; no changes applied');

  if (apply) {
    const bindings = [];
    for (const action of plan.actions) {
      const productId =
        action.kind === 'create'
          ? (await polar.products.create(action.payload)).id
          : action.kind === 'retain'
            ? action.productId
            : null;
      if (!productId) throw new Error('Unreachable plan action');
      bindings.push(
        catalogV2Binding(await polar.products.get({ id: productId }))
      );
    }
    await writePrivate(join(out, 'bindings.json'), {
      version: WORKSPACE_CATALOG_VERSION,
      planHash,
      bindings,
    });
    console.log(JSON.stringify({ applied: true, bindings }, null, 2));
    return;
  }

  // --publish: every slot is retained, equals the active bound catalog in this
  // checkout, and that checkout is already deployed to pay and web.
  assertPublishMatchesBoundCatalog(plan.actions, activeWorkspaceCatalog());
  await assertDeployedContainsHead();
  const published = [];
  for (const action of plan.actions) {
    if (action.kind !== 'retain') continue;
    const product = await polar.products.update({
      id: action.productId,
      productUpdate: { visibility: 'public' },
    });
    if (product.visibility !== 'public')
      throw new Error(`Publish readback failed for ${action.key}`);
    published.push({ key: action.key, productId: product.id });
  }
  console.log(JSON.stringify({ published }, null, 2));
}

main().catch((error: unknown) => {
  // Provider errors can embed response bodies; print only local messages.
  console.error(
    error instanceof Error && error.constructor === Error
      ? error.message
      : `Provisioning failed (${error instanceof Error ? error.name : 'unknown'})`
  );
  process.exitCode = 1;
});
