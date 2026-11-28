import type { WorldObject } from '@tuturuuu/worlds';
import type { LabsImportableBoard } from '../components/labs/LabsMindImportDialog.tsx';
import type {
  LabsEconomySummary,
  LabsNpcAgent,
} from '../components/labs/LabsNpcRosterPanel.tsx';
import type {
  LabsAccessStatus,
  ResearchSession,
  SimulationBudget,
} from '../components/labs/surface-copy.ts';
import type { LabsServer } from '../components/labs/WorldsLabsWorkspaceView.tsx';
import type { CreateBoardInput } from '../components/mind/MindCreateBoardDialog.tsx';
import type { MindPatchProposal } from '../components/mind/MindPatchCard.tsx';
import type { MindBoardSummary } from '../components/mind/surface-copy.ts';
import type { StudioGenerationRequest } from '../components/studio/StudioGenerationPanel.tsx';
import type {
  StudioDraft,
  StudioGenerationState,
  StudioSaveResult,
} from '../components/studio/studio-state.ts';
import { labsWorldsData } from './worlds-data-labs.ts';
import { mindWorldsData } from './worlds-data-mind.ts';
import { studioWorldsData } from './worlds-data-studio.ts';
import {
  sanitizeRejections,
  WorldsDataUnavailableError,
} from './worlds-data-errors.ts';

export {
  WorldsDataRequestError,
  WorldsDataUnavailableError,
} from './worlds-data-errors.ts';

export type MindBoardDetail = {
  board: { id: string; title: string };
  patches: readonly MindPatchProposal[];
};

export type LabsWorkspaceSnapshot = {
  servers: readonly LabsServer[];
  budget: SimulationBudget | null;
  agents: readonly LabsNpcAgent[];
  economy: LabsEconomySummary | null;
  sessions: readonly ResearchSession[];
  importableBoards: readonly LabsImportableBoard[];
};

export type StudioWorkspace = {
  draft: StudioDraft;
  canEdit: boolean;
};

/**
 * Platform data behind the consolidated sections. Each method maps to a
 * `@tuturuuu/internal-api` call on the `apps/web` REST surface, so the routes
 * never issue raw API requests themselves.
 */
export type WorldsDataSource = {
  listMindBoards(wsId: string): Promise<readonly MindBoardSummary[]>;
  createMindBoard(wsId: string, input: CreateBoardInput): Promise<void>;
  getMindBoard(wsId: string, boardId: string): Promise<MindBoardDetail>;
  proposeMindPatch(
    wsId: string,
    boardId: string,
    prompt: string
  ): Promise<void>;
  applyMindPatch(wsId: string, patchId: string): Promise<void>;
  discardMindPatch(wsId: string, patchId: string): Promise<void>;
  getLabsWorkspace(
    serverId: string | null,
    mindWs?: string | null
  ): Promise<LabsWorkspaceSnapshot>;
  importMindBoard(
    serverId: string | null,
    boardId: string,
    mindWs?: string | null
  ): Promise<void>;
  getLabsAccess(): Promise<LabsAccessStatus>;
  requestLabsAccess(note: string): Promise<void>;
  getStudioWorkspace(wsId: string): Promise<StudioWorkspace>;
  saveStudioDraft(input: {
    wsId: string;
    revision: number;
    objects: WorldObject[];
  }): Promise<StudioSaveResult>;
  generateStudioDraft(
    wsId: string,
    request: StudioGenerationRequest
  ): Promise<StudioGenerationState>;
};

const unavailable = () => Promise.reject(new WorldsDataUnavailableError());

/** Rejects every read and write, so an unconnected surface shows its error state. */
export const unavailableWorldsData: WorldsDataSource = {
  listMindBoards: unavailable,
  createMindBoard: unavailable,
  getMindBoard: unavailable,
  proposeMindPatch: unavailable,
  applyMindPatch: unavailable,
  discardMindPatch: unavailable,
  getLabsWorkspace: unavailable,
  importMindBoard: unavailable,
  getLabsAccess: unavailable,
  requestLabsAccess: unavailable,
  getStudioWorkspace: unavailable,
  saveStudioDraft: unavailable,
  generateStudioDraft: unavailable,
};

/**
 * Same-origin `@tuturuuu/internal-api` clients for Mind, Labs and Studio.
 * Rejections carry only a sanitized status.
 */
export const platformWorldsData: WorldsDataSource = sanitizeRejections({
  ...mindWorldsData,
  ...labsWorldsData,
  ...studioWorldsData,
});

let current: WorldsDataSource = unavailableWorldsData;

export function worldsData(): WorldsDataSource {
  return current;
}

/** Installs a data source and returns a function that restores the default. */
export function provideWorldsData(source: WorldsDataSource) {
  current = source;
  return () => {
    current = unavailableWorldsData;
  };
}
