import { useMutation } from '@tanstack/react-query';
import { ChevronRight, CopyPlus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import { BUILTIN_KEYS, builtinBody, builtinId, type BuiltinKey } from '../../../studio/builtin';
import type { ChatChoices, Library } from '../../../studio/types';
import { api } from '../../api';
import { useOpenChat } from '../../chat-api';
import { useI18n } from '../../i18n';
import { Markdown } from '../markdown';
import { SettingsSection } from '../settings-section';
import { useStudioWrite } from './api';
import { BUILTIN_ICONS } from './builtin-icons';
import { startDraft } from './draft';
import { Editor } from './editor';
import './entries.css';

/** The skills that come with the app. They can be tried, copied and turned off, but not changed. */
export function Builtins({ library, retry }: { library: Library; retry?: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const [draft, setDraft] = useState<ReturnType<typeof startDraft>>();
  const write = useStudioWrite();
  const openChat = useOpenChat();
  const attempt = useMutation({
    gcTime: 0,
    // The question waits in the message box. Nothing is sent until the person sends it.
    mutationFn: (key: BuiltinKey) => openChat(undefined, undefined, t(`skill.${key}.try`), async (threadId) => {
      const path = '/api/studio/chat/' + threadId;
      const { revision, chatRevision } = await api<ChatChoices>(path);
      await api(path, { method: 'PUT', body: { revision, chatRevision, ids: [builtinId(key)], locale: language } });
    }),
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <SettingsSection id="skill-builtin" title={t('skill.builtin')} description={t('skill.builtinHint')}>
      <ul className="model-rows">
        {BUILTIN_KEYS.map((key) => {
          const on = !library.builtinOff.includes(key);
          return <Row key={key} skill={key} on={on} busy={write.isPending || attempt.isPending} attempt={() => attempt.mutate(key)}
            turn={(enabled) => write.mutate({ path: 'builtin', method: 'PUT', body: { revision: library.revision, skill: key, enabled } })}
            copy={() => setDraft({ ...startDraft(library.revision), title: t('skill.copyName', { name: t(`skill.${key}.name`) }), body: builtinBody(key, language) })} />;
        })}
      </ul>
      {draft && <Editor kind="skill" initial={draft} library={library} retry={retry} close={() => setDraft(undefined)} />}
    </SettingsSection>
  );
}

function Row({ skill, on, busy, attempt, turn, copy }: {
  skill: BuiltinKey; on: boolean; busy: boolean; attempt: () => void; turn: (on: boolean) => void; copy: () => void;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const Icon = BUILTIN_ICONS[skill];
  const name = t(`skill.${skill}.name`);
  return (
    <li>
      <div className="model-row">
        <button type="button" className="entry-open" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <ChevronRight aria-hidden="true" className="entry-mark" />
          <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="entry-text"><span className="font-medium">{name}</span>
            <span className="text-muted-foreground">{t(`skill.${skill}.line`)}</span></span>
        </button>
        <div className="model-row-actions">
          <Button type="button" size="sm" variant="outline" disabled={!on || busy} title={t('skill.tryName', { name })}
            aria-label={t('skill.tryName', { name })} onClick={attempt}>{t('skill.try')}</Button>
          <Switch className="ms-2" checked={on} disabled={busy} aria-label={t('skill.onName', { name })} onCheckedChange={turn} />
        </div>
      </div>
      <div id={id} hidden={!open} className="entry-full">
        <Markdown text={builtinBody(skill, language)} />
        <Button type="button" size="sm" variant="outline" className="justify-self-start" onClick={copy}><CopyPlus aria-hidden="true" />{t('skill.copy')}</Button>
      </div>
    </li>
  );
}
