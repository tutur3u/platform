/**
 * Provision the versioned workspace catalog (20261126-v2) in Polar.
 *
 *   bun scripts/polar-catalog-v2.ts --organization <id> --out <dir>
 *     Read-only pre-read: products, legacy subscription counts, webhook shape.
 *     Prints the plan and its sha256; writes preread.json (mode 0600).
 *   ... --apply --approve-plan <sha256>
 *     Creates only the planned missing products (private), reads each back and
 *     writes bindings.json. Refuses if the recomputed plan hash differs.
 *   ... --publish --approve-plan <sha256>
 *     After the bound catalog is live: sets exactly the bound products public.
 *
 * Never edits, archives or deletes legacy products, subscriptions or customers.
 * POLAR_ACCESS_TOKEN is read from the environment and never printed.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Product } from '@tuturuuu/payment/polar';
import { createPolarClient } from '../packages/payment/src/polar/server';
import legacyCatalog from '../packages/payment-core/src/approved-workspace-prices.json';
import {
  catalogV2Binding,
  planCatalogV2Provision,
} from '../packages/payment-core/src/catalog-v2-provision';
import { WORKSPACE_CATALOG_VERSION } from '../packages/payment-core/src/workspace-catalog';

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
  const products: Product[] = [];
  for await (const page of await polar.products.list({
    organizationId,
    limit: 100,
  }))
    products.push(...page.result.items);
  for await (const page of await polar.products.list({
    organizationId,
    isArchived: true,
    limit: 100,
  }))
    products.push(...page.result.items);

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

  const plan = {
    catalogVersion: WORKSPACE_CATALOG_VERSION,
    organizationId,
    actions: planCatalogV2Provision(products, organizationId),
  };
  const planHash = sha256(plan);
  await mkdir(out, { recursive: true, mode: 0o700 });
  await writeFile(
    join(out, 'preread.json'),
    JSON.stringify(
      { planHash, plan, legacyProducts, legacySubscriptions },
      null,
      2
    ),
    { mode: 0o600 }
  );
  console.log(
    JSON.stringify(
      {
        mode: apply ? 'apply' : publish ? 'publish' : 'preview',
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
              ? { productId: action.productId }
              : { reason: action.reason }),
        })),
        legacyProducts,
        legacySubscriptions,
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
    await writeFile(
      join(out, 'bindings.json'),
      JSON.stringify(
        { version: WORKSPACE_CATALOG_VERSION, planHash, bindings },
        null,
        2
      ),
      { mode: 0o600 }
    );
    console.log(JSON.stringify({ applied: true, bindings }, null, 2));
    return;
  }

  // --publish: every slot must already be retained (created and bound).
  if (plan.actions.some((action) => action.kind !== 'retain'))
    throw new Error('Publish requires all slots retained; no changes applied');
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
  console.error(error instanceof Error ? error.message : 'Provisioning failed');
  process.exitCode = 1;
});
