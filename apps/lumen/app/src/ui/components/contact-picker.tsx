import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { UserRoundPlus } from '@tuturuuu/icons/lucide';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { useState } from 'react';
import { CONTACTS } from '../../mind/types';
import { useI18n } from '../i18n';
import { profileQuery } from '../mind-api';
import { titlesQuery } from '../queries';
import { Loading } from './loading';

/** Finds the contact who is the person using Lumen, or makes one from what was typed or their profile. */
export function ContactPicker({ onPick }: { onPick: (choice: { record: string } | { name: string }) => void }) {
  const { t } = useI18n();
  const [typed, setTyped] = useState('');
  const [search] = useDebouncedValue(typed, { wait: 150 });
  const contacts = useQuery(titlesQuery(search, CONTACTS, 30));
  const profile = useQuery(profileQuery);
  const name = (typed.trim() || String(profile.data?.me.name ?? '').trim()).slice(0, 200);
  const known = contacts.data?.some((item) => item.title.trim().toLocaleLowerCase() === name.toLocaleLowerCase());
  return (
    <Command label={t('identity.find')} shouldFilter={false}>
      <CommandInput placeholder={t('app.find')} value={typed} onValueChange={setTyped} />
      <CommandList>
        <CommandEmpty>{contacts.isLoading ? <Loading live={false} className="px-3" /> : t('identity.none')}</CommandEmpty>
        <CommandGroup>
          {(contacts.data ?? []).map((item) => (
            <CommandItem key={item.id} value={item.id} onSelect={() => onPick({ record: item.id })}>
              <span className="truncate">{item.title || t('records.untitled')}</span>
            </CommandItem>
          ))}
          {name && contacts.data && !known && <CommandItem value="new" onSelect={() => onPick({ name })}>
            <UserRoundPlus aria-hidden="true" /><span className="truncate">{t('identity.create', { name })}</span>
          </CommandItem>}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}
