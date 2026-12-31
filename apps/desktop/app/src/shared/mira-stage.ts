/** What the pages may ask about Mira's 3D figure. Only Settings may check. */
export const STAGE_CALLS = ['miraStage.on', 'miraStage.figure'] as const;
export const STAGE_CHECK = 'miraStage.check';

/** Whether the figure's file can be used, and if not, why. */
export type FigureCheck = 'ready' | 'missing' | 'damaged';
