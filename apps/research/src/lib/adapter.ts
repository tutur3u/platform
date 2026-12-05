import type { ProjectSnapshot, ResearchProject } from './view-model';

/**
 * The data port for Research screens. The stub below answers with an honest
 * empty project until the research-core store is wired in; screens never read
 * a data source directly.
 */
export interface ResearchDataAdapter {
  listProjects: (workspaceId: string) => Promise<ResearchProject[]>;
  getProjectSnapshot: (
    workspaceId: string,
    projectId: string
  ) => Promise<ProjectSnapshot | null>;
}

const LUMEN: ResearchProject = {
  id: 'lumen',
  name: 'Lumen',
  description: null,
};

export function emptySnapshot(project: ResearchProject): ProjectSnapshot {
  return {
    project,
    filesAdded: 0,
    readPercent: 0,
    readMinutesLeft: null,
    factsWaiting: 0,
    ideasTotal: 0,
    ideas: [],
    quality: null,
  };
}

/** Lists project #1 with no data, so every screen shows its empty state. */
export const stubResearchAdapter: ResearchDataAdapter = {
  listProjects: async () => [LUMEN],
  getProjectSnapshot: async (_workspaceId, projectId) =>
    projectId === LUMEN.id ? emptySnapshot(LUMEN) : null,
};
