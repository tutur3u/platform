import { Drama } from '@tuturuuu/icons';
import type { MeetToolDefinition } from '../meet-tool';
import { ParleyPanel } from './parley-panel';

/** Parley scenario roleplay, presented to the room as a live activity. */
export const liveParleyTool: MeetToolDefinition = {
  id: 'live-parley',
  label: 'meet.call.live_activities.parley.title',
  icon: Drama,
  Panel: ParleyPanel,
};
