import { useQuery } from '@tanstack/react-query';
import { UserRound, UserRoundCheck } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@tuturuuu/ui/popover';
import { useRef, useState } from 'react';
import { CONTACTS, OWNER_LABELS, PROFILES } from '../../mind/types';
import { useIdentity } from '../identity';
import { useI18n } from '../i18n';
import { relationshipsQuery } from '../learning-api';
import { ContactPicker } from './contact-picker';
import { tip } from './graph-row';
import { useLinkRecords } from './relationship-editor';

const OWNER: readonly string[] = Object.values(OWNER_LABELS);

/** Links a record to the person as its owner in one press. The first time, it asks who they are and then goes on. */
export function MineButton({ record, compact }: { record: { id: string; collectionId: string }; /** Only the icon on a narrow screen. */ compact?: boolean }) {
  const { t, language } = useI18n();
  const { identity, me, busy, save } = useIdentity();
  const link = useLinkRecords();
  const [asking, setAsking] = useState(false);
  const [linking, setLinking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const person = record.collectionId === CONTACTS || record.collectionId === PROFILES;
  const links = useQuery({ ...relationshipsQuery(record.id), enabled: !person });
  if (person || !identity || !links.data) return null;
  const yours = Boolean(me && links.data.relationships.some((item) => item.record.id === me.id && OWNER.includes(item.label.toLowerCase())));
  const claim = async (owner: NonNullable<typeof me>) => {
    setLinking(true);
    await link(record.id, owner, OWNER_LABELS[language]);
    setLinking(false);
  };
  const Icon = yours ? UserRoundCheck : UserRound;
  const text = t(yours ? 'identity.yours' : 'identity.mine');
  return (
    <Popover open={asking} onOpenChange={setAsking}>
      <PopoverAnchor asChild>
        {/* It stays in place once pressed, so the focus is not lost. */}
        <Button ref={button} type="button" size="sm" variant={compact ? 'ghost' : 'outline'} data-mine={yours ? 'yes' : 'no'} aria-disabled={yours || busy || linking || undefined} {...(compact ? tip(text) : { title: text })}
          aria-haspopup={me ? undefined : 'dialog'} aria-expanded={me ? undefined : asking}
          className={compact ? 'h-8 shrink-0 @max-[860px]:w-8 @max-[860px]:px-0 aria-disabled:opacity-60' : 'h-7 aria-disabled:opacity-60'}
          onClick={() => { if (yours || busy || linking) return; if (me) void claim(me); else setAsking(!asking); }}>
          <Icon aria-hidden="true" /><span className={compact ? '@max-[860px]:sr-only' : undefined}>{text}</span>
        </Button>
      </PopoverAnchor>
      <PopoverContent className="w-80 max-w-[calc(100vw-1rem)] p-0" align="start" collisionPadding={8} aria-label={t('identity.choose')}
        onInteractOutside={(event) => { if (button.current?.contains(event.target as Node)) event.preventDefault(); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); button.current?.focus(); }}>
        <p className="border-b px-3 py-2.5 text-sm">{t('identity.first')}</p>
        <ContactPicker onPick={(choice) => {
          setAsking(false);
          void save(choice).then((next) => next?.record && claim(next.record));
        }} />
      </PopoverContent>
    </Popover>
  );
}
