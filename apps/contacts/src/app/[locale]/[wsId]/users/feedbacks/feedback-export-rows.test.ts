import type { WorkspaceUserFeedbackRecord } from '@tuturuuu/internal-api/users-feedbacks';
import { describe, expect, it } from 'vitest';
import { rowsToCsvBlob } from '@/lib/spreadsheet-export';
import { toFeedbackExportRows } from './feedback-export-rows';

const feedback = {
  id: 'feedback-1',
  user_id: 'user-1',
  group_id: 'group-1',
  creator_id: null,
  content: '=HYPERLINK("https://attacker.example","Open")\nsecond line',
  require_attention: true,
  created_at: '2026-04-10T10:00:00.000Z',
  user_name: '@Mai',
  group_name: 'Lớp A - tối',
  creator_name: 'Binh',
} as WorkspaceUserFeedbackRecord;

describe('feedback CSV export', () => {
  it('escapes formula-leading feedback text and keeps plain text', async () => {
    const [header, row] = (
      await rowsToCsvBlob(toFeedbackExportRows([feedback])).text()
    ).split('\r\n');

    expect(header).toBe(
      'ID,Target User,Group,Creator,Requires Attention,Content,Created At,User ID,Group ID,Creator ID'
    );
    expect(row).toBe(
      `feedback-1,"'@Mai",Lớp A - tối,Binh,Yes,"'=HYPERLINK(""https://attacker.example"",""Open"")\nsecond line",2026-04-10T10:00:00.000Z,user-1,group-1,`
    );
  });
});
