import type { WorkspaceAIExecution } from '@tuturuuu/types';
import { describe, expect, it, vi } from 'vitest';
import { costExportCsv } from './cost-export-csv';

vi.mock('../utils/cost-calculator', () => ({
  calculateCost: () => ({ totalCostUSD: 0.5, totalCostVND: 12_500 }),
}));

const execution = {
  id: 'exec-1',
  model_id: '=HYPERLINK("https://attacker.example")\nmodel',
  input_tokens: -1,
  output_tokens: 20,
  reasoning_tokens: 0,
  total_tokens: 19,
  created_at: '2026-04-10T10:00:00.000Z',
} as WorkspaceAIExecution;

describe('AI execution cost CSV', () => {
  it('escapes formula-leading model ids and keeps token counts numeric', () => {
    const [header, ...data] = costExportCsv([
      execution,
      { ...execution, id: 'exec-2', model_id: 'google/gemini-2.5-flash' },
    ]).split('\n');

    expect(header).toBe(
      '"ID","Model","Input Tokens","Output Tokens","Reasoning Tokens","Total Tokens","Cost (USD)","Cost (VND)","Created At"'
    );
    expect(data[0]).toBe(`"exec-1","'=HYPERLINK(""https://attacker.example"")`);
    expect(data[1]).toMatch(/^model","-1","20","0","19","/);
    expect(data[2]).toMatch(/^"exec-2","google\/gemini-2\.5-flash","-1",/);
  });
});
