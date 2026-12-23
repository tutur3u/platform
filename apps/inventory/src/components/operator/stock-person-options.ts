import type { InventoryStockBeneficiaryOption } from '@tuturuuu/internal-api/inventory';
import { describePeople } from '@tuturuuu/utils/person-names';

/**
 * Options for the person picker. `people` matched in the browser, `found` is
 * the server's answer to `search`. A person the server found who has nothing
 * but an id stays in the list.
 */
export function stockPersonOptions({
  found,
  people,
  search,
}: {
  found: InventoryStockBeneficiaryOption[];
  people: InventoryStockBeneficiaryOption[];
  search: string;
}) {
  const unnamed = search.trim()
    ? found.filter((person) => !person.name && !person.email)
    : [];
  const unnamedIds = new Set(unnamed.map((person) => person.id));
  const listedIds = new Set(people.map((person) => person.id));
  const listed = [
    ...people,
    ...unnamed.filter((person) => !listedIds.has(person.id)),
  ];
  const descriptions = describePeople(listed, { sameNameOnly: true });

  return listed.map((person) => {
    const label = person.name ?? person.email ?? person.id;
    const description =
      person.nickname === undefined ? undefined : descriptions.get(person.id);
    return {
      id: person.id,
      name: description ? `${label} (${description})` : label,
      ...(unnamedIds.has(person.id) ? { searchText: search } : {}),
    };
  });
}
