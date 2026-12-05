import type { ModelHost } from '@tuturuuu/research-core';
import type { CostEstimate, OperationCounts } from './types';

export interface ModelPrice {
  /** USD per million input tokens. */
  inputPerMillionTokens: number;
  /** USD per million output tokens. */
  outputPerMillionTokens: number;
}

export interface PriceTable {
  version: string;
  /** Text units per token used to turn counted UTF-16 units into tokens. */
  unitsPerToken: number;
  /** Keyed `<hostId>/<modelId>`; a host-kind default applies when no exact entry exists. */
  models: Readonly<Record<string, ModelPrice>>;
  hostKindDefaults: Partial<Record<ModelHost['kind'], ModelPrice>>;
  /** USD per million storage operations of the hosted pipeline. */
  operations: {
    artifactReadsPerMillion: number;
    artifactWritesPerMillion: number;
    resultWritesPerMillion: number;
  };
}

/**
 * Checked-in planning prices. Bench never reads provider billing. Models on
 * our own GPU nodes or client machines carry no per-token charge here (their
 * hardware is a fixed cost), and the local reference baseline is free.
 * Gateway-routed third-party models are unpriced until an entry is added for
 * that exact host and model, so a missing price shows up as `unpriced`
 * instead of a guessed number.
 */
export const defaultPriceTable: PriceTable = {
  version: 'lumen-prices-2026-12',
  unitsPerToken: 4,
  models: {},
  hostKindDefaults: {
    'our-gpu-node': { inputPerMillionTokens: 0, outputPerMillionTokens: 0 },
    'client-machines': { inputPerMillionTokens: 0, outputPerMillionTokens: 0 },
  },
  operations: {
    artifactReadsPerMillion: 0.36,
    artifactWritesPerMillion: 4.5,
    resultWritesPerMillion: 1,
  },
};

export function emptyOperations(): OperationCounts {
  return {
    modelExtractCalls: 0,
    inputUnits: 0,
    outputUnits: 0,
    artifactReads: 0,
    artifactWrites: 0,
    resultWrites: 0,
  };
}

/** Cost = operation counts × the price table. Pure arithmetic, no provider readback. */
export function estimateCost(
  operations: OperationCounts,
  model: { modelId: string; host: ModelHost },
  table: PriceTable = defaultPriceTable
): CostEstimate {
  const price =
    table.models[`${model.host.id}/${model.modelId}`] ??
    table.hostKindDefaults[model.host.kind];
  const storage =
    (operations.artifactReads * table.operations.artifactReadsPerMillion +
      operations.artifactWrites * table.operations.artifactWritesPerMillion +
      operations.resultWrites * table.operations.resultWritesPerMillion) /
    1_000_000;
  if (!price)
    return {
      usd: null,
      unpriced: [`${model.host.id}/${model.modelId}`],
      priceTableVersion: table.version,
    };
  const inputTokens = operations.inputUnits / table.unitsPerToken;
  const outputTokens = operations.outputUnits / table.unitsPerToken;
  const usd =
    storage +
    (inputTokens * price.inputPerMillionTokens +
      outputTokens * price.outputPerMillionTokens) /
      1_000_000;
  return {
    usd: Math.round(usd * 1_000_000) / 1_000_000,
    unpriced: [],
    priceTableVersion: table.version,
  };
}
