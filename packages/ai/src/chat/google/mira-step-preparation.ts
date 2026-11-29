import { DEV_MODE } from '@tuturuuu/utils/constants';
import { stepCountIs } from 'ai';
import { shouldPresentWorkspaceArtifact } from '../mira-artifact-intent';
import {
  buildActiveToolsFromSelected,
  countRenderUiAttemptsInSteps,
  extractSelectedToolsFromSteps,
  getWorkspaceArtifactProgress,
  hasRenderableRenderUiInSteps,
  hasSuccessfulWorkspaceContextResolutionInSteps,
  hasToolCallInSteps,
  removeWorkspaceDiscoveryTools,
  shouldForceGoogleSearchForLatestUserMessage,
  shouldForceRenderUiForLatestUserMessage,
  shouldForceWorkspaceMembersForLatestUserMessage,
  shouldPreferMarkdownTablesForLatestUserMessage,
  shouldResolveWorkspaceContextForLatestUserMessage,
  shouldUseParallelChecksForLatestUserMessage,
  wasToolEverSelectedInSteps,
} from '../mira-render-ui-policy';
import { getMiraToolLoopReason } from '../mira-tool-loop-guard';
import {
  type ChatStepCreditBudget,
  createChatCreditStepGuard,
} from './chat-step-budget';

const MIRA_MAX_STEPS = 25;

/**
 * Mira's tool-loop stop conditions and per-step credit limits. The loop ends
 * after 25 steps, and its last allowed step is always a text answer.
 */
export function createMiraToolLoop(budget: ChatStepCreditBudget) {
  const guard = createChatCreditStepGuard(budget, { maxSteps: MIRA_MAX_STEPS });
  return {
    stopWhen: [stepCountIs(MIRA_MAX_STEPS), guard.stopWhen],
    limitStep: guard.limitStep,
  };
}

export function buildMiraStepPolicyBase(
  processedMessages: Parameters<typeof shouldPresentWorkspaceArtifact>[0],
  needsDayOverview: boolean
): Omit<PrepareMiraToolStepInput, 'steps'> {
  return {
    forceWorkspaceArtifact: shouldPresentWorkspaceArtifact(processedMessages),
    forceRenderUi: shouldForceRenderUiForLatestUserMessage(processedMessages),
    forceGoogleSearch:
      shouldForceGoogleSearchForLatestUserMessage(processedMessages),
    preferMarkdownTables:
      shouldPreferMarkdownTablesForLatestUserMessage(processedMessages),
    needsWorkspaceContextResolution:
      shouldResolveWorkspaceContextForLatestUserMessage(processedMessages),
    needsWorkspaceMembersTool:
      shouldForceWorkspaceMembersForLatestUserMessage(processedMessages),
    needsParallelChecks:
      shouldUseParallelChecksForLatestUserMessage(processedMessages),
    needsDayOverview,
  };
}

/** `no_action_needed` declares the reply needs no tools, so answer in text next. */
function calledOnlyNoActionNeeded(step: unknown): boolean {
  const toolCalls = (step as { toolCalls?: Array<{ toolName?: string }> })
    ?.toolCalls;
  return (
    Array.isArray(toolCalls) &&
    toolCalls.length > 0 &&
    toolCalls.every((call) => call?.toolName === 'no_action_needed')
  );
}

export type PrepareMiraToolStepInput = {
  steps: unknown[];
  forceGoogleSearch: boolean;
  forceRenderUi: boolean;
  forceWorkspaceArtifact?: boolean;
  needsDayOverview?: boolean;
  needsParallelChecks: boolean;
  needsWorkspaceContextResolution: boolean;
  needsWorkspaceMembersTool: boolean;
  preferMarkdownTables: boolean;
};

export function prepareMiraToolStep({
  steps,
  forceGoogleSearch,
  forceRenderUi,
  forceWorkspaceArtifact,
  needsDayOverview,
  needsParallelChecks,
  needsWorkspaceContextResolution,
  needsWorkspaceMembersTool,
  preferMarkdownTables,
}: PrepareMiraToolStepInput): {
  toolChoice?: 'required' | 'none';
  activeTools: string[];
} {
  if (forceWorkspaceArtifact) forceRenderUi = false;
  const artifact = getWorkspaceArtifactProgress(steps);
  if (forceWorkspaceArtifact && !artifact.completed && artifact.attempts >= 3)
    return { toolChoice: 'none', activeTools: [] };
  if (
    forceWorkspaceArtifact &&
    !artifact.completed &&
    (!needsWorkspaceContextResolution ||
      hasSuccessfulWorkspaceContextResolutionInSteps(steps))
  ) {
    return { toolChoice: 'required', activeTools: ['show_workspace_artifact'] };
  }
  if (getMiraToolLoopReason(steps) || calledOnlyNoActionNeeded(steps.at(-1)))
    return { toolChoice: 'none', activeTools: [] };
  if (steps.length === 0) {
    if (forceGoogleSearch) {
      return {
        toolChoice: 'required',
        activeTools: ['google_search'],
      };
    }

    if (needsDayOverview && !needsWorkspaceContextResolution) {
      return { toolChoice: 'required', activeTools: ['get_day_overview'] };
    }

    if (needsParallelChecks) {
      return {
        toolChoice: 'required',
        activeTools: ['run_parallel_checks', 'search_tools', 'select_tools'],
      };
    }

    if (needsWorkspaceContextResolution) {
      return {
        toolChoice: 'required',
        activeTools: [
          'list_accessible_workspaces',
          'get_workspace_context',
          'set_workspace_context',
          'search_tools',
          'select_tools',
        ],
      };
    }

    if (needsWorkspaceMembersTool) {
      return {
        toolChoice: 'required',
        activeTools: [
          'get_workspace_context',
          'list_workspace_members',
          'search_tools',
          'select_tools',
        ],
      };
    }

    return {
      activeTools: ['search_tools', 'select_tools', 'no_action_needed'],
    };
  }

  const selectedTools = extractSelectedToolsFromSteps(steps);
  const workspaceContextResolved =
    hasSuccessfulWorkspaceContextResolutionInSteps(steps);
  const MAX_RENDER_UI_ATTEMPTS = 2;
  const renderUiAttempts = countRenderUiAttemptsInSteps(steps);
  const renderUiExhausted = renderUiAttempts >= MAX_RENDER_UI_ATTEMPTS;
  const filterRenderUiForMarkdownTables =
    preferMarkdownTables && !forceRenderUi;
  const filterSearchForMarkdownTables =
    preferMarkdownTables && !forceGoogleSearch;
  const normalizedSelectedTools = selectedTools.filter(
    (toolName) =>
      !(filterRenderUiForMarkdownTables && toolName === 'render_ui') &&
      !(filterSearchForMarkdownTables && toolName === 'google_search')
  );
  const toolsAfterResolution = workspaceContextResolved
    ? removeWorkspaceDiscoveryTools(normalizedSelectedTools)
    : normalizedSelectedTools;
  const toolsForBuild = renderUiExhausted
    ? toolsAfterResolution.filter((t) => t !== 'render_ui')
    : toolsAfterResolution;

  if (needsWorkspaceContextResolution && !workspaceContextResolved) {
    const hasListedAccessibleWorkspaces = hasToolCallInSteps(
      steps,
      'list_accessible_workspaces'
    );

    return {
      toolChoice: 'required',
      activeTools: hasListedAccessibleWorkspaces
        ? [
            'get_workspace_context',
            'set_workspace_context',
            'search_tools',
            'select_tools',
          ]
        : [
            'list_accessible_workspaces',
            'get_workspace_context',
            'set_workspace_context',
            'search_tools',
            'select_tools',
          ],
    };
  }

  if (
    needsWorkspaceMembersTool &&
    !hasToolCallInSteps(steps, 'list_workspace_members')
  ) {
    const selected = buildActiveToolsFromSelected(toolsForBuild).filter(
      (toolName) =>
        toolName !== 'no_action_needed' &&
        toolName !== 'select_tools' &&
        toolName !== 'get_workspace_context' &&
        toolName !== 'list_workspace_members'
    );
    const active = [
      'get_workspace_context',
      'list_workspace_members',
      ...selected,
      'search_tools',
      'select_tools',
    ];

    return {
      toolChoice: 'required',
      activeTools: Array.from(new Set(active)),
    };
  }

  if (forceGoogleSearch && !hasToolCallInSteps(steps, 'google_search')) {
    return { toolChoice: 'required', activeTools: ['google_search'] };
  }

  if (
    needsParallelChecks &&
    !hasToolCallInSteps(steps, 'run_parallel_checks')
  ) {
    const active = buildActiveToolsFromSelected(toolsForBuild)
      .filter((toolName) => toolName !== 'no_action_needed')
      .concat('run_parallel_checks', 'search_tools', 'select_tools');

    return {
      toolChoice: 'required',
      activeTools: Array.from(new Set(active)),
    };
  }

  if (
    DEV_MODE &&
    forceRenderUi &&
    !preferMarkdownTables &&
    !hasRenderableRenderUiInSteps(steps) &&
    !renderUiExhausted
  ) {
    const active = [
      ...normalizedSelectedTools.filter(
        (toolName) =>
          toolName !== 'select_tools' && toolName !== 'no_action_needed'
      ),
      'render_ui',
      'search_tools',
      'select_tools',
    ];

    return {
      toolChoice: 'required',
      activeTools: Array.from(new Set(active)),
    };
  }

  const renderUiSelectedEver =
    normalizedSelectedTools.includes('render_ui') ||
    wasToolEverSelectedInSteps(steps, 'render_ui');
  if (
    DEV_MODE &&
    renderUiSelectedEver &&
    !preferMarkdownTables &&
    !hasRenderableRenderUiInSteps(steps) &&
    !renderUiExhausted
  ) {
    const active = buildActiveToolsFromSelected(toolsForBuild)
      .filter((toolName) => toolName !== 'no_action_needed')
      .concat('render_ui', 'search_tools', 'select_tools');
    return {
      toolChoice: 'required',
      activeTools: Array.from(new Set(active)),
    };
  }

  if (hasRenderableRenderUiInSteps(steps)) {
    const active = buildActiveToolsFromSelected(toolsForBuild)
      .filter((toolName) => toolName !== 'render_ui')
      .concat('search_tools', 'select_tools');
    return {
      activeTools: Array.from(new Set(active)),
    };
  }

  return {
    activeTools: buildActiveToolsFromSelected(toolsForBuild),
  };
}
