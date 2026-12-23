import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { toast } from '@tuturuuu/ui/sonner';
import { useI18n } from '../i18n';
import { chooseKey, keysQuery, listedSlots } from '../keys-api';
import { sourcePart } from '../lib/model-sources';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import '../keys.css';

const NONE = '__none__';

/**
 * Which saved key a cloud provider uses, under its model picker. Choosing one puts it in
 * use for Generate, Ask, Chat and model discovery alike. Only names are listed.
 */
export function KeyChoice({ provider, id }: { provider: string; id: string }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const keys = useQuery(keysQuery);
  const entry = keys.data?.providers.find((item) => item.name === provider);
  if (!entry) return null;
  const usable = listedSlots(entry).filter((slot) => slot.set && !slot.pending);
  const label = (slot: { id: string; label: string }) => slot.label || t('keys.defaultLabel');
  const chosen = usable.some((slot) => slot.id === entry.active) ? (entry.active as string) : NONE;

  if (keys.data?.slots === 'damaged') {
    return (
      <p className="key-choice text-destructive" role="alert">
        {t('error.key_slots_damaged')}
      </p>
    );
  }

  if (!usable.length) {
    return (
      <p className="key-choice">
        <Link to="/settings" search={{ settingsTab: 'models', settingsPart: sourcePart(provider) }} className="underline underline-offset-2">
          {t('keys.addInSettings')}
        </Link>
      </p>
    );
  }

  const choose = async (slot: string) => {
    if (slot === NONE) return;
    try {
      await chooseKey(client, provider, slot);
    } catch (failure) {
      toast.error(errorMessage(failure));
    }
  };

  return (
    <div className="key-choice">
      <label htmlFor={id} title={t('keys.inUseFor', { provider: entry.label })}>
        {t('keys.inUseFor', { provider: entry.label })}
      </label>
      <Select value={chosen} onValueChange={(slot) => void choose(slot)}>
        <SelectTrigger id={id} className="h-7 min-w-0 max-w-56 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {chosen === NONE && <SelectItem value={NONE} disabled>{t('keys.noneActive')}</SelectItem>}
          {usable.map((slot) => (
            <SelectItem key={slot.id} value={slot.id}>
              {label(slot)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
