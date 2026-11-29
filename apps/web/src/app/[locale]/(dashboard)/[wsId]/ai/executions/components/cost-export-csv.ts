import type { WorkspaceAIExecution } from '@tuturuuu/types';
import { matrixToSafeCsv } from '@tuturuuu/utils/csv-safe';
import { calculateCost } from '../utils/cost-calculator';

/** Execution cost rows as CSV, with formula-leading text escaped. */
export function costExportCsv(executions: readonly WorkspaceAIExecution[]) {
  const headers = [
    'ID',
    'Model',
    'Input Tokens',
    'Output Tokens',
    'Reasoning Tokens',
    'Total Tokens',
    'Cost (USD)',
    'Cost (VND)',
    'Created At',
  ];
  const rows = executions.map((execution) => {
    const cost = calculateCost(execution.model_id, {
      inputTokens: execution.input_tokens,
      outputTokens: execution.output_tokens,
      reasoningTokens: execution.reasoning_tokens,
      totalTokens: execution.total_tokens,
    });

    return [
      execution.id,
      execution.model_id,
      execution.input_tokens,
      execution.output_tokens,
      execution.reasoning_tokens,
      execution.total_tokens,
      cost.totalCostUSD.toFixed(8),
      cost.totalCostVND.toFixed(2),
      new Date(execution.created_at).toISOString(),
    ];
  });

  return matrixToSafeCsv([headers, ...rows], { newline: '\n', quoteAll: true });
}

export function costExportCsvBlob(executions: readonly WorkspaceAIExecution[]) {
  return new Blob([costExportCsv(executions)], {
    type: 'text/csv;charset=utf-8;',
  });
}
