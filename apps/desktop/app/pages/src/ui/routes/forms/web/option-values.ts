const GENERATED_VALUE = /^opt_([0-9a-f]{12})$/;

/**
 * The value answers and logic rules store for a new option. It is random and
 * never changes, so it cannot be mistaken for the value of another option,
 * whatever happens to the labels. Options created earlier keep the value that
 * was derived from their first label.
 */
export function createOptionValue(id: string) {
  return `opt_${id.replaceAll('-', '').slice(0, 12)}`;
}

export function isGeneratedOptionValue(value: string) {
  return GENERATED_VALUE.test(value);
}

export type AnswerLocale = 'en' | 'vi';

const REMOVED_OPTION: Record<AnswerLocale, string> = {
  en: 'Removed option',
  vi: 'Lựa chọn đã xoá',
};

/** Names an option that no longer exists by the only thing known of it. */
export function removedOptionLabel(value: string, locale: AnswerLocale) {
  const code = GENERATED_VALUE.exec(value)?.[1]?.slice(0, 6).toUpperCase();
  return `${REMOVED_OPTION[locale]} (${code ?? value})`;
}
