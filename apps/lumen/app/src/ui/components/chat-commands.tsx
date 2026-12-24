import { MessageSquarePlus } from '@tuturuuu/icons/lucide';
import { cn } from '@tuturuuu/utils/format';
import { useI18n } from '../i18n';
import { newChatKeys } from '../lib/new-chat';
import { shortcutText } from './shortcuts-section';
import './chat-commands.css';

/** What can be typed with a slash in front, in the order it is offered. */
export const COMMANDS = [{ name: '/new', label: 'chat.new', hint: 'command.newHint', icon: MessageSquarePlus, keys: () => newChatKeys().keys }] as const;
export type Command = typeof COMMANDS[number];

/** Those that begin with what was typed. Nothing once the text is more than one word. */
export const commandsFor = (text: string): readonly Command[] => /^\/\S*$/.test(text) ? COMMANDS.filter(({ name }) => name.startsWith(text.toLowerCase())) : [];

/** The small menu over the question box. The keyboard stays in the box, which says what is marked here. */
export function CommandMenu({ id, commands, marked, onChoose }: { id: string; commands: readonly Command[]; marked: number; onChoose: () => void }) {
  const { t } = useI18n();
  return (
    <div id={id} role="listbox" aria-label={t('command.list')} className="chat-commands" data-slot="chat-commands">
      {commands.map((command, index) => (
        <div key={command.name} id={`${id}-${index}`} role="option" aria-selected={index === marked} className={cn(index === marked && 'bg-accent text-accent-foreground')}
          // The box keeps the keyboard.
          onPointerDown={(event) => event.preventDefault()} onClick={onChoose}>
          <command.icon aria-hidden="true" />
          <span className="chat-commands-text"><strong>{command.name}</strong> {t(command.label)}<small>{t(command.hint)}</small></span>
          <kbd className="max-sm:hidden">{shortcutText(command.keys())}</kbd>
        </div>
      ))}
    </div>
  );
}
