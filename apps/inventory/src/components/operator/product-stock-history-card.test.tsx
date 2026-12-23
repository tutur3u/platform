import type { InventoryStockMovement } from '@tuturuuu/internal-api/inventory';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MovementCard } from './product-stock-history-card';

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

const movement: InventoryStockMovement = {
  beneficiary: null,
  beneficiaryId: null,
  delta: 2,
  direction: 'added',
  id: 'movement-1',
  note: null,
  operator: null,
  operatorId: 'person-1',
  quantity: 2,
  timestamp: '2026-07-18T13:03:00.000Z',
  unit: null,
  unitId: 'unit-1',
  warehouse: null,
  warehouseId: 'warehouse-1',
};

function renderOperator(name: string | null, email: string | null) {
  return renderToStaticMarkup(
    <MovementCard
      locale="en"
      movement={{ ...movement, operator: { email, id: 'person-1', name } }}
    />
  );
}

describe('MovementCard', () => {
  it('shows the name, or the email when the answer has one', () => {
    expect(renderOperator('Ada', 'ada@example.invalid')).toContain('>Ada<');
    expect(renderOperator(null, 'ada@example.invalid')).toContain(
      '>ada@example.invalid<'
    );
  });

  it('shows a neutral text for a person without a name', () => {
    const html = renderOperator(null, null);
    expect(html).toContain('>common.unnamed<');
    expect(html).not.toContain('person-1');
  });
});
