import { describe, expect, it } from 'vitest';
import { prepareMiraToolStep } from './mira-step-preparation';

describe('prepareMiraToolStep', () => {
  it('allows an answer after Gemini reports a native server search', () => {
    const result = prepareMiraToolStep({
      steps: [
        { toolResults: [{ toolName: 'server:GOOGLE_SEARCH_WEB', output: {} }] },
      ],
      forceGoogleSearch: true,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: false,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });
    expect(result.toolChoice).toBeUndefined();
  });
  it('answers in text right after a step that only called no_action_needed', () => {
    const base = {
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: false,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    };
    const noAction = {
      toolCalls: [{ toolName: 'no_action_needed', toolCallId: 'c1' }],
      toolResults: [
        {
          toolName: 'no_action_needed',
          toolCallId: 'c1',
          output: { ok: true },
        },
      ],
    };
    expect(prepareMiraToolStep({ ...base, steps: [noAction] })).toEqual({
      toolChoice: 'none',
      activeTools: [],
    });
    expect(
      prepareMiraToolStep({
        ...base,
        steps: [
          {
            toolCalls: [
              { toolName: 'no_action_needed', toolCallId: 'c1' },
              { toolName: 'search_tools', toolCallId: 'c2' },
            ],
          },
        ],
      }).toolChoice
    ).toBeUndefined();
  });
  it('keeps the first optional-tool step lean so text can stream quickly', () => {
    const result = prepareMiraToolStep({
      steps: [],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: false,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });

    expect(result.toolChoice).toBeUndefined();
    expect(result.activeTools).toEqual([
      'search_tools',
      'select_tools',
      'no_action_needed',
    ]);
  });

  it('requires the search executor before answering explicit web requests', () => {
    const result = prepareMiraToolStep({
      steps: [],
      forceGoogleSearch: true,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: false,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });

    expect(result.toolChoice).toBe('required');
    expect(result.activeTools).toEqual(['google_search']);
  });

  it('calls get_day_overview first for read-only agenda asks', () => {
    const base = {
      steps: [],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsDayOverview: true,
      needsParallelChecks: false,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    };
    expect(
      prepareMiraToolStep({ ...base, needsWorkspaceContextResolution: false })
    ).toEqual({ toolChoice: 'required', activeTools: ['get_day_overview'] });
    // A named other workspace must be resolved before reading its agenda.
    expect(
      prepareMiraToolStep({ ...base, needsWorkspaceContextResolution: true })
        .activeTools
    ).toContain('set_workspace_context');
  });

  it('forces parallel checks for explicit verification requests', () => {
    const result = prepareMiraToolStep({
      steps: [],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: true,
      needsWorkspaceContextResolution: false,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });

    expect(result.toolChoice).toBe('required');
    expect(result.activeTools).toEqual([
      'run_parallel_checks',
      'search_tools',
      'select_tools',
    ]);
  });

  it('forces workspace resolution tools before task tools for explicit workspace requests', () => {
    const result = prepareMiraToolStep({
      steps: [
        {
          toolCalls: [
            {
              toolName: 'select_tools',
              args: { tools: ['get_my_tasks'] },
            },
          ],
        },
      ],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: true,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });

    expect(result.toolChoice).toBe('required');
    expect(result.activeTools).toEqual([
      'list_accessible_workspaces',
      'get_workspace_context',
      'set_workspace_context',
      'search_tools',
      'select_tools',
    ]);
  });

  it('continues forcing workspace switch after listing accessible workspaces', () => {
    const result = prepareMiraToolStep({
      steps: [
        {
          toolCalls: [
            {
              toolName: 'select_tools',
              args: { tools: ['get_my_tasks'] },
            },
          ],
        },
        {
          toolCalls: [
            {
              toolName: 'list_accessible_workspaces',
              args: {},
            },
          ],
        },
      ],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: true,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });

    expect(result.toolChoice).toBe('required');
    expect(result.activeTools).toEqual([
      'get_workspace_context',
      'set_workspace_context',
      'search_tools',
      'select_tools',
    ]);
  });

  it('returns to selected tools after workspace context has been switched', () => {
    const result = prepareMiraToolStep({
      steps: [
        {
          toolCalls: [
            {
              toolName: 'select_tools',
              args: { tools: ['get_my_tasks'] },
            },
          ],
        },
        {
          toolCalls: [
            {
              toolName: 'list_accessible_workspaces',
              args: {},
            },
          ],
        },
        {
          toolCalls: [
            {
              toolName: 'set_workspace_context',
              args: { workspaceId: '00000000-0000-0000-0000-000000000000' },
            },
          ],
          toolResults: [
            {
              toolName: 'set_workspace_context',
              output: {
                success: true,
                workspaceContextId: '00000000-0000-0000-0000-000000000000',
              },
            },
          ],
        },
      ],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: true,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });

    expect(result.activeTools).toContain('get_my_tasks');
  });

  it('treats a successful workspace context read as resolved to avoid repeat context calls', () => {
    const result = prepareMiraToolStep({
      steps: [
        {
          toolCalls: [
            {
              toolName: 'select_tools',
              args: { tools: ['create_task'] },
            },
          ],
        },
        {
          toolCalls: [
            {
              toolName: 'get_workspace_context',
              args: {},
            },
          ],
          toolResults: [
            {
              toolName: 'get_workspace_context',
              output: {
                currentWorkspaceContext: {
                  workspaceContextId: 'personal',
                  wsId: 'workspace-personal',
                  name: 'Personal',
                  personal: true,
                },
              },
            },
          ],
        },
      ],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: true,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });

    expect(result.toolChoice).toBeUndefined();
    expect(result.activeTools).toEqual([
      'create_task',
      'search_tools',
      'select_tools',
    ]);
  });

  it('drops workspace discovery tools from selected tools after context resolution succeeds', () => {
    const result = prepareMiraToolStep({
      steps: [
        {
          toolCalls: [
            {
              toolName: 'select_tools',
              args: {
                tools: [
                  'get_workspace_context',
                  'set_workspace_context',
                  'create_task',
                ],
              },
            },
          ],
        },
        {
          toolCalls: [
            {
              toolName: 'set_workspace_context',
              args: { workspaceId: 'personal' },
            },
          ],
          toolResults: [
            {
              toolName: 'set_workspace_context',
              output: {
                success: true,
                workspaceContextId: 'personal',
              },
            },
          ],
        },
      ],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: true,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });

    expect(result.toolChoice).toBeUndefined();
    expect(result.activeTools).toEqual([
      'create_task',
      'search_tools',
      'select_tools',
    ]);
  });

  it('keeps forcing workspace resolution until set_workspace_context succeeds', () => {
    const result = prepareMiraToolStep({
      steps: [
        {
          toolCalls: [
            {
              toolName: 'select_tools',
              args: { tools: ['create_time_tracking_entry'] },
            },
          ],
        },
        {
          toolCalls: [
            {
              toolName: 'list_accessible_workspaces',
              args: {},
            },
          ],
          toolResults: [
            {
              toolName: 'list_accessible_workspaces',
              output: {
                workspaces: [{ id: 'zeus-id', name: 'Zeus' }],
              },
            },
          ],
        },
        {
          toolCalls: [
            {
              toolName: 'set_workspace_context',
              args: { workspaceId: 'Zeus' },
            },
          ],
          toolResults: [
            {
              toolName: 'set_workspace_context',
              output: {
                error:
                  'Workspace name "Zeus" is ambiguous. Use the workspace ID instead.',
              },
            },
          ],
        },
      ],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: true,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    });

    expect(result.toolChoice).toBe('required');
    expect(result.activeTools).toEqual([
      'get_workspace_context',
      'set_workspace_context',
      'search_tools',
      'select_tools',
    ]);
  });

  it('forces the workspace members tool for member queries', () => {
    const result = prepareMiraToolStep({
      steps: [
        {
          toolCalls: [
            {
              toolName: 'select_tools',
              args: { tools: ['list_workspace_members'] },
            },
          ],
        },
      ],
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: false,
      needsWorkspaceMembersTool: true,
      preferMarkdownTables: false,
    });

    expect(result.toolChoice).toBe('required');
    expect(result.activeTools).toEqual([
      'get_workspace_context',
      'list_workspace_members',
      'search_tools',
      'select_tools',
    ]);
  });
});

it('requires the search executor after discovery without accepting another selector call', () => {
  const result = prepareMiraToolStep({
    steps: [
      {
        toolResults: [
          {
            toolName: 'select_tools',
            output: { selectedTools: ['google_search'] },
          },
        ],
      },
    ],
    forceGoogleSearch: true,
    forceRenderUi: false,
    needsParallelChecks: false,
    needsWorkspaceContextResolution: false,
    needsWorkspaceMembersTool: false,
    preferMarkdownTables: false,
  });
  expect(result.activeTools).toContain('google_search');
  expect(result.toolChoice).toBe('required');
});

it('preserves required workspace operations when search was selected', () => {
  const result = prepareMiraToolStep({
    steps: [
      {
        toolResults: [
          {
            toolName: 'select_tools',
            output: { selectedTools: ['google_search'] },
          },
        ],
      },
    ],
    forceGoogleSearch: false,
    forceRenderUi: false,
    needsParallelChecks: false,
    needsWorkspaceContextResolution: false,
    needsWorkspaceMembersTool: true,
    preferMarkdownTables: false,
  });
  expect(result.toolChoice).toBe('required');
  expect(result.activeTools).toContain('list_workspace_members');
});

it('requires the artifact opener for presentation and never repeats it after completion', () => {
  const input = {
    steps: [],
    forceWorkspaceArtifact: true,
    forceGoogleSearch: false,
    forceRenderUi: false,
    needsParallelChecks: false,
    needsWorkspaceContextResolution: false,
    needsWorkspaceMembersTool: false,
    preferMarkdownTables: false,
  };
  expect(prepareMiraToolStep(input)).toEqual({
    toolChoice: 'required',
    activeTools: ['show_workspace_artifact'],
  });
  expect(
    prepareMiraToolStep({ ...input, needsWorkspaceContextResolution: true })
      .activeTools
  ).toContain('set_workspace_context');
  expect(
    prepareMiraToolStep({
      ...input,
      steps: [
        {
          toolCalls: [{ toolName: 'show_workspace_artifact' }],
          toolResults: [
            { toolName: 'show_workspace_artifact', output: { success: true } },
          ],
        },
      ],
    }).toolChoice
  ).not.toBe('required');
});

it.each([undefined, { error: 'Invalid artifact' }])(
  'retries unfinished or failed artifact presentation with a bounded attempt budget',
  (output) => {
    const attempt = {
      toolCalls: [{ toolName: 'show_workspace_artifact' }],
      toolResults: output
        ? [{ toolName: 'show_workspace_artifact', output }]
        : [],
    };
    const options = {
      forceWorkspaceArtifact: true,
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: false,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    };
    expect(prepareMiraToolStep({ ...options, steps: [attempt] })).toEqual({
      toolChoice: 'required',
      activeTools: ['show_workspace_artifact'],
    });
    expect(
      prepareMiraToolStep({ ...options, steps: [attempt, attempt, attempt] })
    ).toEqual({ toolChoice: 'none', activeTools: [] });
  }
);

it('opens the requested artifact after repeated discovery instead of disabling it', () => {
  const step = {
    toolCalls: [
      {
        toolName: 'select_tools',
        toolCallId: 'select',
        input: { tools: ['show_workspace_artifact'] },
      },
    ],
    toolResults: [
      {
        toolName: 'select_tools',
        toolCallId: 'select',
        output: { ok: true, selectedTools: ['show_workspace_artifact'] },
      },
    ],
  };
  expect(
    prepareMiraToolStep({
      steps: [step, step],
      forceWorkspaceArtifact: true,
      forceGoogleSearch: false,
      forceRenderUi: false,
      needsParallelChecks: false,
      needsWorkspaceContextResolution: false,
      needsWorkspaceMembersTool: false,
      preferMarkdownTables: false,
    })
  ).toEqual({
    toolChoice: 'required',
    activeTools: ['show_workspace_artifact'],
  });
});
