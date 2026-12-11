/**
 * Name of the singleton RoadmapActivity object that the scheduled writer and
 * the page loaders share. It keeps the failure fence and the resumable commit
 * ledger beside its snapshot, so a new name for both sides starts all three
 * afresh.
 */
export const ROADMAP_ACTIVITY_INSTANCE = 'v4';
