/**
 * The room Mira notice text a participant's on choice is hashed over. The
 * browser builds it with its translations and the Meet Worker rebuilds it
 * with the server's, so both hash the same lines in the same order. It has
 * no framework imports: callers pass their own translate function for the
 * `meet.mira_consent` namespace.
 */
export type MiraNoticeTranslate = (key: string) => string;

/**
 * Which notice a meeting shows: `self` when each person's device transcribes
 * only their own voice, so turning Mira off stops only that voice.
 */
export type MiraNoticeMode = 'room' | 'self';

/**
 * Info keys shown beside the box and in About Mira, in order; every one is
 * required content. `info_assessment` discloses what the assessment
 * analysis reads, who sees its report and how long its data is kept.
 */
export const MIRA_CONSENT_INFO_KEYS = [
  'info_what',
  'info_controller',
  'info_data',
  'info_assessment',
  'info_readers',
  'info_retention',
  'info_limits',
  'info_sensitive',
  'info_off',
] as const;

/**
 * The info keys for one meeting's mode, with exactly one turning-off line.
 * The account flow describes Mira with `info_what_account`, since it has no
 * tick box.
 */
export function miraConsentInfoKeys(
  mode: MiraNoticeMode = 'room',
  accountFlow = false
) {
  return MIRA_CONSENT_INFO_KEYS.map((key) =>
    key === 'info_off' && mode === 'self'
      ? 'info_off_self'
      : key === 'info_what' && accountFlow
        ? 'info_what_account'
        : key
  );
}

/** The tick box notice: its label, the 18+ line and every info line. */
export function miraConsentText(
  t: MiraNoticeTranslate,
  mode: MiraNoticeMode = 'room'
) {
  return [
    t('box_label'),
    t('adults'),
    ...miraConsentInfoKeys(mode).map((key) => t(key)),
  ].join('\n');
}

/**
 * The account flow's per-meeting notice: the room notice shown beside the
 * personal switch and the About Mira lines in the same control.
 */
export function miraRoomChoiceText(
  t: MiraNoticeTranslate,
  mode: MiraNoticeMode = 'room'
) {
  return [
    t('room_notice'),
    ...miraConsentInfoKeys(mode, true).map((key) => t(key)),
  ].join('\n');
}

/** The notice an on choice is given under, for its flow and mode. */
export function miraChoiceNoticeText(
  t: MiraNoticeTranslate,
  {
    mode = 'room',
    accountFlow,
  }: { mode?: MiraNoticeMode; accountFlow: boolean }
) {
  return accountFlow ? miraRoomChoiceText(t, mode) : miraConsentText(t, mode);
}
