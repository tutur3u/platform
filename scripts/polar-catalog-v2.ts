/**
 * Provision the versioned workspace catalog (20261126-v2) in Polar.
 *
 *   bun scripts/polar-catalog-v2.ts --organization <id> --out <dir> [--apply|--publish]
 *     Without --approve-plan this is read-only for every mode: it reads
 *     products, legacy subscription counts and webhook shape, prints the mode-specific plan
 *     and its sha256, writes preread-<mode>.json (0600) and stops.
 *   ... --apply --approve-plan <sha256>
 *     Creates only the planned missing products (private), reads each back and
 *     writes bindings.json. Refuses if the recomputed plan hash differs, the
 *     tree is dirty, production pay does not serve this checkout's catalog
 *     sources, or the catalog webhook is not ready. On a partial failure it
 *     prints the created product ids for a rollback packet.
 *   ... --publish --approve-plan <sha256>
 *     Sets exactly the bound products public, only when this clean checkout's
 *     active bound catalog matches every product and price id, the production
 *     pay and web builds descend from HEAD with identical catalog sources, and
 *     the catalog webhook is enabled, raw and subscribed to product events.
 *
 * Never edits, archives or deletes legacy products, subscriptions or customers.
 * POLAR_ACCESS_TOKEN is read from the environment and never printed.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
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

// Production apps: pay projects product webhooks and lists plans, web serves
// public prices. Creating products needs pay; publishing needs both.
const PAY = { app: 'pay', url: 'https://pay.tuturuuu.com/api/build-info' };
const WEB = { app: 'web', url: 'https://tuturuuu.com/api/build-info' };
// Files whose content decides how deployed code projects, lists and serves
// catalog products.
const CATALOG_SOURCES = [
  'packages/payment-core/src/workspace-catalog.ts',
  'packages/payment-core/src/approved-workspace-prices.json',
  'packages/payment-core/src/polar-product-helper.ts',
  'packages/payment-core/src/polar-price.ts',
  'packages/payment-core/src/billing-helper.ts',
  'packages/payment-core/src/public-prices.ts',
  'apps/pay/src/app/api/payment/webhooks/route.ts',
  'apps/pay/src/app/api/cron/payment/products/route.ts',
];
// Git always runs in the repository this script and its imports come from.
const REPO_ROOT = resolve(import.meta.dirname, '..');
const git = (args: string[]) =>
  execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
const gitOk = (args: string[]) => {
  try {
    execFileSync('git', args, { cwd: REPO_ROOT, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

/**
 * A provider write is safe only when the imported code is the committed HEAD
 * and each deployed app serves a descendant of HEAD whose catalog sources are
 * byte-identical to HEAD. Older pay builds reject two-price products with a
 * webhook 500 and list only one page of products.
 */
async function assertDeployedServesThisCatalog(
  apps: readonly { app: string; url: string }[]
) {
  if (git(['status', '--porcelain']) !== '')
    throw new Error('Working tree is not clean; nothing changed');
  const head = git(['rev-parse', 'HEAD']);
  for (const { app, url } of apps) {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    const body: unknown = response.ok
      ? await response.json().catch(() => null)
      : null;
    const info =
      body && typeof body === 'object'
        ? (body as { appName?: unknown; commitHash?: unknown })
        : {};
    const commit = info.commitHash;
    if (
      info.appName !== app ||
      typeof commit !== 'string' ||
      !/^[0-9a-f]{40}$/.test(commit)
    )
      throw new Error(`No ${app} build info at ${url}; nothing changed`);
    if (
      !gitOk(['merge-base', '--is-ancestor', head, commit]) ||
      !gitOk(['diff', '--quiet', head, commit, '--', ...CATALOG_SOURCES])
    )
      throw new Error(
        `${app} serves ${commit.slice(0, 12)}, which does not serve this catalog; nothing changed`
      );
  }
}

type WebhookSummary = {
  endpointsInOrganization: number;
  catalogEndpoints: { enabled: boolean; format: string; events: string[] }[];
};

function assertCatalogWebhookReady(webhook: WebhookSummary) {
  const [endpoint, ...rest] = webhook.catalogEndpoints;
  if (
    !endpoint ||
    rest.length > 0 ||
    !endpoint.enabled ||
    endpoint.format !== 'raw' ||
    !endpoint.events.includes('product.created') ||
    !endpoint.events.includes('product.updated')
  )
    throw new Error('Catalog webhook is not ready; nothing published');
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
    (endpoint) =>
      endpoint.organizationId === organizationId &&
      endpoint.url === PRODUCTION_CATALOG_WEBHOOK_URL
  );
  const webhook: WebhookSummary = {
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
    webhook,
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
    await assertDeployedServesThisCatalog([PAY]);
    assertCatalogWebhookReady(webhook);
    const bindings = [];
    const created: string[] = [];
    try {
      for (const action of plan.actions) {
        let productId: string;
        if (action.kind === 'create') {
          productId = (await polar.products.create(action.payload)).id;
          created.push(productId);
        } else if (action.kind === 'retain') productId = action.productId;
        else throw new Error('Unreachable plan action');
        const product = await polar.products.get({ id: productId });
        if (product.visibility !== 'private' || product.isArchived)
          throw new Error(
            `Readback for ${action.key} is not private and active`
          );
        bindings.push(catalogV2Binding(product));
      }
    } catch (error) {
      // Product ids are not secret; they are what a rollback packet needs.
      console.error(
        JSON.stringify({ partial: true, createdProductIds: created })
      );
      throw error;
    }
    await writePrivate(join(out, 'bindings.json'), {
      version: WORKSPACE_CATALOG_VERSION,
      planHash,
      bindings,
    });
    console.log(JSON.stringify({ applied: true, bindings }, null, 2));
    return;
  }

  // --publish: every slot is retained and equals the active bound catalog of
  // this clean checkout, pay and web serve that same catalog, and the webhook
  // that projects the change is ready.
  assertPublishMatchesBoundCatalog(plan.actions, activeWorkspaceCatalog());
  await assertDeployedServesThisCatalog([PAY, WEB]);
  assertCatalogWebhookReady(webhook);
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
