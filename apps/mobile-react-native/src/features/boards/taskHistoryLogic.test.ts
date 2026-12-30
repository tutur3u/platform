import {
  buildRevertFieldDiffs,
  computeChangedRevertFields,
  formatActivityDetail,
  formatActivityVerb,
  formatTaskLinkLabel,
  groupTaskLinksByKind,
  inspectOpenableLink,
  isEventRestorable,
  isTaskLinkRemovable,
  isValidHttpsTaskLink,
  MAX_TASK_LINK_URL_LENGTH,
  normalizeHttpsTaskLinkUrl,
  normalizeTaskLinkKind,
  parseCommentBlocks,
  summarizeCommentExcerpt,
  summarizeRichDescription,
} from './taskHistoryLogic';
import type {
  TaskLink,
  TaskRevertCurrentState,
  TaskSnapshot,
  TaskTimelineEvent,
} from './taskHistoryTypes';

describe('taskHistoryLogic', () => {
  test('inspectOpenableLink accepts only https via shared URL parser and extracts host', () => {
    expect(inspectOpenableLink('https://docs.example/spec?a=1')).toEqual({
      scheme: 'https',
      host: 'docs.example',
      href: 'https://docs.example/spec?a=1',
    });
    expect(inspectOpenableLink('http://docs.example/run')).toBeNull();
    expect(inspectOpenableLink('javascript:alert(1)')).toBeNull();
    expect(inspectOpenableLink('file:///etc/passwd')).toBeNull();
    expect(inspectOpenableLink('https://user:pass@example.com')).toBeNull();
    expect(inspectOpenableLink('/relative/path')).toBeNull();
  });

  test('isValidHttpsTaskLink and normalizeHttpsTaskLinkUrl match server https + 2048-char rules', () => {
    expect(
      isValidHttpsTaskLink('https://github.com/tutur3u/platform/pull/1')
    ).toBe(true);
    expect(isValidHttpsTaskLink('http://insecure.example')).toBe(false);
    expect(isValidHttpsTaskLink('not a link')).toBe(false);

    expect(
      normalizeHttpsTaskLinkUrl('  HTTPS://Docs.Example/Path?Key=Value  ')
    ).toBe('https://Docs.Example/Path?Key=Value');

    const exactLimit = `https://a.co/${'x'.repeat(MAX_TASK_LINK_URL_LENGTH - 'https://a.co/'.length)}`;
    const overLimit = `${exactLimit}y`;
    expect(isValidHttpsTaskLink(exactLimit)).toBe(true);
    expect(isValidHttpsTaskLink(overLimit)).toBe(false);
    expect(normalizeHttpsTaskLinkUrl(overLimit)).toBeNull();
  });

  test('normalizeTaskLinkKind and groupTaskLinksByKind recognize server snake_case kinds', () => {
    expect(normalizeTaskLinkKind('pull_request')).toBe('pullRequest');
    expect(normalizeTaskLinkKind('ci_run')).toBe('ciRun');

    const links: TaskLink[] = [
      { id: 'u1', url: 'https://a.example', kind: 'url' },
      { id: 'x1', url: 'https://b.example', kind: 'custom_kind' },
      {
        id: 'p1',
        url: 'https://github.com/o/r/pull/9',
        kind: 'pull_request',
        externalId: '9',
      },
      {
        id: 'ci1',
        url: 'https://github.com/o/r/actions/runs/1',
        kind: 'ci_run',
        title: 'CI',
      },
      { url: 'https://legacy.example', kind: 'url', legacy: true },
    ];
    const groups = groupTaskLinksByKind(links);
    expect(groups.map((g) => g.kind)).toEqual(['pullRequest', 'ciRun', 'url']);
    expect(groups[2]?.links.map((l) => l.url)).toEqual([
      'https://a.example',
      'https://b.example',
      'https://legacy.example',
    ]);
    expect(formatTaskLinkLabel(links[2]!)).toBe('#9');
    expect(isTaskLinkRemovable(links[0]!)).toBe(true);
    expect(isTaskLinkRemovable(links[4]!)).toBe(false);
  });

  test('comment parsing and excerpts name unsupported images, tables, HTML, and unsafe links', () => {
    const body = [
      'Check [Spec](https://docs.example/spec) and [Bad](javascript:alert(1))',
      '![Architecture diagram](https://cdn.example/arch.png)',
      '| Col A | Col B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '<iframe src="https://evil.example"></iframe>',
    ].join('\n');

    const blocks = parseCommentBlocks(body);
    expect(blocks.some((b) => b.type === 'unsupportedTable')).toBe(true);
    expect(blocks.some((b) => b.type === 'unsupportedHtml')).toBe(true);

    const excerpt = summarizeCommentExcerpt(body, 'en', 300);
    expect(excerpt).toContain('Spec (docs.example)');
    expect(excerpt).toContain('Bad (Unsupported link)');
    expect(excerpt).toContain('Image not shown: Architecture diagram');
    expect(excerpt).toContain('Table content (plain text)');
    expect(excerpt).toContain('Unsupported HTML content');
  });

  test('isEventRestorable and activity wording match Flutter', () => {
    const updated: TaskTimelineEvent = {
      id: 'e1',
      type: 'field_updated',
      fieldName: 'priority',
    };
    const commented: TaskTimelineEvent = {
      id: 'e2',
      type: 'comment_added',
      comment: { id: 'c1', body: '![](https://img.example/a.png)' },
    };
    expect(isEventRestorable(updated)).toBe(true);
    expect(isEventRestorable(commented)).toBe(false);
    expect(formatActivityVerb(updated, 'en')).toBe('changed priority');
    expect(formatActivityVerb(commented, 'en')).toBe('commented');
    expect(formatActivityDetail(commented, 'en')).toContain('Image not shown');
  });

  test('snapshot diffing computes exact changed fields and from -> to values including rich text', () => {
    const current: TaskRevertCurrentState = {
      id: 't1',
      name: 'Now',
      description: JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Current body' }],
          },
          { type: 'image', attrs: { alt: 'Wireframe' } },
        ],
      }),
      priority: 'high',
      startDate: '2026-12-26T00:00:00Z',
      listId: 'l2',
      listName: 'In Progress',
      completed: true,
      assignees: [{ id: 'u1', name: 'Minh' }],
      labels: [{ id: 'lb1', name: 'Mobile' }],
      projects: [],
    };
    const snapshot: TaskSnapshot = {
      name: 'Before',
      description: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Old body' }] },
          { type: 'table', content: [] },
        ],
      },
      priority: 'low',
      startDate: '2026-12-26T00:00:00.000+00:00',
      listId: 'l1',
      listName: 'Backlog',
      completed: false,
      assignees: [{ id: 'u2', name: 'Linh' }],
      labels: [{ id: 'lb1', name: 'Mobile' }],
      projects: [],
    };

    expect(computeChangedRevertFields(snapshot, current)).toEqual([
      'name',
      'description',
      'priority',
      'listId',
      'completed',
      'assignees',
    ]);

    const diffs = buildRevertFieldDiffs(snapshot, current, 'en');
    const byField = Object.fromEntries(diffs.map((d) => [d.field, d]));
    expect(byField.name?.fromValue).toBe('Now');
    expect(byField.name?.toValue).toBe('Before');
    expect(byField.priority?.fromValue).toBe('High');
    expect(byField.priority?.toValue).toBe('Low');
    expect(byField.listId?.fromValue).toBe('In Progress');
    expect(byField.listId?.toValue).toBe('Backlog');
    expect(byField.completed?.fromValue).toBe('Completed');
    expect(byField.completed?.toValue).toBe('Incomplete');
    expect(byField.assignees?.fromValue).toBe('Minh');
    expect(byField.assignees?.toValue).toBe('Linh');
    expect(byField.description?.fromValue).toContain(
      'Image not shown: Wireframe'
    );
    expect(byField.description?.toValue).toContain(
      'Table content (plain text)'
    );
    expect(
      summarizeRichDescription(
        { type: 'doc', content: [{ type: 'callout' }] },
        'en'
      )
    ).toContain('Unsupported content: callout');
  });

  test('computeChangedRevertFields skips unloaded undefined fields and diffs loaded empty fields', () => {
    const snapshot: TaskSnapshot = {
      name: 'Before',
      description: 'Old description',
      priority: 'high',
      startDate: '2026-12-20T00:00:00Z',
      endDate: '2026-12-25T23:59:59Z',
      estimationPoints: 5,
      listId: 'l1',
      completed: true,
      assignees: [{ id: 'u1', name: 'Minh' }],
      labels: [{ id: 'lb1', name: 'Mobile' }],
      projects: [{ id: 'pr1', name: 'Launch' }],
    };

    // Unloaded (undefined) fields on currentTask must never appear as diffs.
    const partiallyLoaded: TaskRevertCurrentState = {
      id: 't1',
      name: 'Now',
      listId: 'l1',
    };
    expect(computeChangedRevertFields(snapshot, partiallyLoaded)).toEqual([
      'name',
    ]);

    // Loaded-and-empty (null, false, []) fields are compared and offered.
    const loadedEmpty: TaskRevertCurrentState = {
      id: 't1',
      name: 'Before',
      description: null,
      priority: null,
      startDate: null,
      endDate: null,
      estimationPoints: null,
      listId: 'l1',
      completed: false,
      assignees: [],
      labels: [],
      projects: [],
    };
    expect(computeChangedRevertFields(snapshot, loadedEmpty)).toEqual([
      'description',
      'priority',
      'startDate',
      'endDate',
      'estimationPoints',
      'completed',
      'assignees',
      'labels',
      'projects',
    ]);
  });
});
