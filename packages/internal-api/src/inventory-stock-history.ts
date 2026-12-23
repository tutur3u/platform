export type InventoryStockMovementPerson = {
  id: string;
  name: string | null;
  email: string | null;
};

export type InventoryStockMovementRelation = {
  id: string;
  name: string | null;
};

export type InventoryStockMovement = {
  id: string;
  delta: number;
  direction: 'added' | 'removed';
  quantity: number;
  warehouseId: string;
  warehouse: InventoryStockMovementRelation | null;
  unitId: string;
  unit: InventoryStockMovementRelation | null;
  operatorId: string;
  operator: InventoryStockMovementPerson | null;
  beneficiaryId: string | null;
  beneficiary: InventoryStockMovementPerson | null;
  note: string | null;
  timestamp: string;
};

export type InventoryStockHistoryResponse = {
  data: InventoryStockMovement[];
  pagination: { hasMore: boolean; limit: number; offset: number };
};

export type InventoryStockBeneficiaryOption = InventoryStockMovementPerson & {
  /** Present when the email is left out, to tell people apart. */
  nickname?: string | null;
};

export type InventoryStockBeneficiariesResponse = {
  data: InventoryStockBeneficiaryOption[];
};
