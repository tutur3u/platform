import type { LiveActivitiesApi } from '../hooks/use-live-activities';
import { toolIdOf } from '../stage-layout/activity-ids';
import type { ActivityTile } from './activities-pages';

/** What a stage id lists as: its name, icon and launch action. */
export type LiveTileFields = Pick<
  ActivityTile,
  'label' | 'icon' | 'active' | 'open'
>;

const catalogId = (stageId: string) => toolIdOf(stageId) ?? stageId;

/**
 * The tiles a room with live activities adds to the catalog: every live
 * entry this person may join, and every kind a start grant lets them start,
 * that the room's tool visibility leaves out. Without them a guest, an
 * ungranted participant or a granted starter in a room that shows tools to
 * hosts only would not see what is live, nor start what they were granted.
 */
export function withLiveTiles(
  tiles: readonly ActivityTile[],
  live: LiveActivitiesApi | null,
  describe: (stageId: string) => LiveTileFields | null | undefined
): ActivityTile[] {
  if (!live) return [...tiles];
  const listed = new Set(tiles.map((tile) => tile.stageId));
  const added: ActivityTile[] = [];
  const add = (stageId: string, startOnly: boolean) => {
    if (listed.has(stageId)) return;
    const fields = describe(stageId);
    if (!fields) return;
    listed.add(stageId);
    added.push({
      id: catalogId(stageId),
      stageId,
      ...fields,
      ...(startOnly ? { startOnly } : {}),
    });
  };
  for (const stageId of live.openable) add(stageId, false);
  for (const stageId of live.granted) add(stageId, true);
  return [...tiles, ...added];
}
