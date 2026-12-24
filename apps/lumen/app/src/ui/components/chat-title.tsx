import { Input } from '@tuturuuu/ui/input';
import { useEffect, useRef, useState } from 'react';
import { isRenameKey, type NamedChat, useSaveChat } from '../chat-actions';
import { layerOpen } from '../chat-keyboard';
import { useI18n } from '../i18n';
import { softens } from '../lib/list-motion';

/** The name of a chat, written where it stands. Enter and leaving save it; Escape and an empty field keep the old one. */
export function ChatTitleField({ chat, className, onDone }: { chat: NamedChat; className: string; /** `keys` when it was ended with the keyboard, which then needs a new place. */ onDone: (keys: boolean) => void }) {
  const { t } = useI18n();
  const save = useSaveChat();
  const [title, setTitle] = useState(chat.title);
  const ended = useRef(false);
  const store = () => {
    const next = title.trim();
    if (!ended.current && next && next !== chat.title) save.mutate({ chat, change: { title: next } });
  };
  const end = (keep: boolean, keys: boolean) => {
    if (ended.current) return;
    if (keep) store();
    ended.current = true;
    onDone(keys);
  };
  // The list around it can close while somebody writes.
  const latest = useRef(store);
  latest.current = store;
  useEffect(() => () => latest.current(), []);
  return (
    <Input autoFocus value={title} maxLength={120} placeholder={t('hint.chat')} aria-label={t('chat.name')} className={className} data-own-escape=""
      onFocus={(event) => event.target.select()}
      onChange={(event) => setTitle(event.target.value)}
      onBlur={(event) => {
        // Another window in front: the field is still the one in use here.
        if (document.activeElement !== event.target) end(true, false);
      }}
      onKeyDown={(event) => {
        // Some browsers tell of a word that is still being written only with this number.
        if (event.nativeEvent.isComposing || event.keyCode === 229 || (event.key !== 'Enter' && event.key !== 'Escape')) return;
        event.preventDefault();
        event.stopPropagation();
        end(event.key === 'Enter', true);
      }} />
  );
}

/** The name above the open chat. A double click or the key for renaming turns it into a field. */
export function ChatTitle({ chat, label, naming, onNaming, onDone }: {
  chat: NamedChat; label: string; naming: boolean; onNaming: (naming: boolean) => void; onDone: () => void;
}) {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isRenameKey(event) || layerOpen()) return;
      event.preventDefault();
      onNaming(true);
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [onNaming]);
  const place = 'max-w-full font-semibold text-base tracking-tight @lg:flex-1';
  if (naming) return <ChatTitleField chat={chat} className={`-my-1 h-8 min-w-0 px-2 md:text-base ${place}`} onDone={(keys) => { onNaming(false); if (keys) onDone(); }} />;
  return <h2 ref={softens} className={`truncate ${place}`} title={label} onDoubleClick={() => onNaming(true)}>{label}</h2>;
}
