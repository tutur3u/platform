import { useI18n } from '../../i18n';
import type { Search } from './types';

/** A search that leaves this Mac is named, also when the answer is written here. That is never cut off. */
export function SearchLine({ search }: { search?: Search }) {
  const { t } = useI18n();
  if (!search || search.place === 'device') return null;
  return (
    <p className="break-words px-3.5 pt-2 text-muted-foreground text-xs">
      {t(`chat.app.search.${search.place}`, { who: search.who ?? '' })}
    </p>
  );
}

/**
 * Val is outside this Mac, and no window asks before a question goes there. So this always stands beside Send. Another
 * model reads the whole chat, also what was asked of Val in it.
 */
export function ValLine({ other }: { other?: string }) {
  const { t } = useI18n();
  return (
    <p className="break-words px-3.5 pt-2 text-muted-foreground text-xs">
      {other
        ? t('chat.app.valBefore', { model: other })
        : t('chat.app.valGoes')}
    </p>
  );
}
