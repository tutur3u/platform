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
