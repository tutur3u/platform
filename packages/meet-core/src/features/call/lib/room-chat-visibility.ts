import { hidesEarlierChat } from '@tuturuuu/realtime/meet';

/**
 * Whether people who join later miss chat sent before they arrived. Only a
 * room that advertises `chatHistory` applies the setting; others keep every
 * message visible to later arrivals.
 */
export function roomHidesEarlierChat(state: {
  settings?: { hideEarlierChat?: boolean };
  settingsFeatures?: readonly string[];
}) {
  return (
    (state.settingsFeatures?.includes('chatHistory') ?? false) &&
    hidesEarlierChat(state.settings)
  );
}
