/**
 * Name of the singleton RoadmapActivity object that the scheduled writer and
 * the page loaders share. A fenced object (three consecutive failed slots)
 * admits no further work, so recovery deploys a new name for both sides; the
 * active object keeps the resumable commit ledger beside its snapshot.
 */
export const ROADMAP_ACTIVITY_INSTANCE = 'v3';
