import type {
  InventoryCostProfile,
  InventoryCostProfileListQuery,
  InventoryListResponse,
} from '@tuturuuu/internal-api/inventory';

type CostProfileListLoader = (
  wsId: string,
  query: InventoryCostProfileListQuery
) => Promise<InventoryListResponse<InventoryCostProfile>>;

/** Reads every page, or fails as a whole. */
export async function loadAllCostProfiles({
  listProfiles,
  pageSize = 100,
  wsId,
}: {
  listProfiles: CostProfileListLoader;
  pageSize?: number;
  wsId: string;
}) {
  // A profile added between two pages moves a row to the next page, so a row
  // can arrive twice.
  const profiles = new Map<string, InventoryCostProfile>();
  let page = 1;
  let received = 0;
  let total = Number.POSITIVE_INFINITY;

  while (received < total) {
    const response = await listProfiles(wsId, { page, pageSize });
    for (const profile of response.data) profiles.set(profile.id, profile);
    received += response.data.length;
    total = response.count;
    if (response.data.length < pageSize) break;
    page += 1;
  }

  return [...profiles.values()];
}
