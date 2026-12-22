import { describe, expect, it } from 'vitest';
import { loadReportEmailPreview } from './email-preview';

function database(
  missing = false,
  configError = false,
  generationMode = 'manual',
  learnerName = 'Learner'
) {
  const calls: Array<[string, string, unknown[]]> = [];
  const from = (table: string) => {
    const data =
      table === 'workspace_configs'
        ? [
            { id: 'BRAND_NAME', value: 'Easy Center' },
            {
              id: 'REPORT_INTRO',
              value: '{{user_name}} · {{group_name}} · {{group_manager_name}}',
            },
          ]
        : missing
          ? null
          : {
              title: 'August',
              content: 'Learning',
              feedback: 'Feedback',
              score: 0,
              user_full_name: learnerName,
              group_name: 'Class',
              creator_full_name: 'Teacher',
              user_email: 'learner@example.com',
              generation_mode: generationMode,
            };
    const proxy = new Proxy(
      {},
      {
        get(_, property) {
          if (property === 'then')
            return Promise.resolve({
              data,
              error:
                configError && table === 'workspace_configs'
                  ? new Error('Config failed')
                  : null,
            }).then.bind(
              Promise.resolve({
                data,
                error:
                  configError && table === 'workspace_configs'
                    ? new Error('Config failed')
                    : null,
              })
            );
          return (...args: unknown[]) => {
            calls.push([table, String(property), args]);
            return proxy;
          };
        },
      }
    );
    return proxy;
  };
  return { client: { from, schema: () => ({ from }) }, calls };
}
describe('workspace-scoped email preview', () => {
  it('applies explicit workspace and report filters to both queries', async () => {
    const { client, calls } = database();
    const preview = await loadReportEmailPreview(
      client as never,
      'workspace',
      'report'
    );
    expect(calls).toContainEqual([
      'external_user_monthly_reports_workspace_view',
      'eq',
      ['user_ws_id', 'workspace'],
    ]);
    expect(calls).toContainEqual([
      'external_user_monthly_reports_workspace_view',
      'eq',
      ['id', 'report'],
    ]);
    expect(calls).toContainEqual([
      'external_user_monthly_reports_workspace_view',
      'eq',
      ['group_ws_id', 'workspace'],
    ]);
    expect(calls).toContainEqual([
      'workspace_configs',
      'eq',
      ['ws_id', 'workspace'],
    ]);
    expect(preview.recipient).toBe('learner@example.com');
    expect(preview.html).toContain('<strong>Learner</strong>');
    expect(preview.html).toContain('0.0');
    expect(preview.html).toContain('Easy Center');
  });
  it.each([
    ['ai', true],
    ['manual', false],
  ])('reads whether AI drafted a report: %s', async (mode, drafted) => {
    const { client, calls } = database(false, false, mode);
    const { html } = await loadReportEmailPreview(
      client as never,
      'workspace',
      'report'
    );
    const columns = calls.find(
      ([table, method]) =>
        table === 'external_user_monthly_reports_workspace_view' &&
        method === 'select'
    )?.[2][0];
    expect(String(columns).split(',')).toContain('generation_mode');
    expect(html.includes('Drafted with AI.')).toBe(drafted);
  });
  it.each([
    [true, false],
    [false, true],
  ])(
    'with hideAddressNames %s an address as a name is shown: %s',
    async (hideAddressNames, shown) => {
      const { client } = database(false, false, 'manual', 'jo@example.com');
      const { html } = await loadReportEmailPreview(
        client as never,
        'workspace',
        'report',
        null,
        hideAddressNames
      );
      expect(html.includes('jo@example.com')).toBe(shown);
    }
  );
  it('limits the report to the actor groups when a group list is given', async () => {
    const { client, calls } = database();
    await loadReportEmailPreview(client as never, 'workspace', 'report', [
      'group-a',
    ]);
    expect(calls).toContainEqual([
      'external_user_monthly_reports_workspace_view',
      'in',
      ['group_id', ['group-a']],
    ]);
  });
  it('does not restrict groups for workspace-wide readers', async () => {
    const { client, calls } = database();
    await loadReportEmailPreview(client as never, 'workspace', 'report', null);
    expect(calls.some(([, method]) => method === 'in')).toBe(true);
    expect(
      calls.some(
        ([table, method]) =>
          table === 'external_user_monthly_reports_workspace_view' &&
          method === 'in'
      )
    ).toBe(false);
  });
  it('fails closed for absent reports and failed template reads', async () => {
    await expect(
      loadReportEmailPreview(
        database(true).client as never,
        'workspace',
        'report'
      )
    ).rejects.toThrow('Report not found');
    await expect(
      loadReportEmailPreview(
        database(false, true).client as never,
        'workspace',
        'report'
      )
    ).rejects.toThrow('Config failed');
  });
});
