import { Link } from '@tanstack/react-router';
import { History } from '@tuturuuu/icons/lucide';
import { Fragment } from 'react';
import type { ChatTurn } from '../../chat/types';
import { useI18n } from '../i18n';

/** The older chats an answer was written with. No model writes this. */
export function OlderChats({ chats, onLeave }: { chats: NonNullable<ChatTurn['olderChats']>; onLeave: () => void }) {
  const { t } = useI18n();
  return (
    <p className="chat-left-out" title={t('chat.olderHint')}>
      <History aria-hidden="true" />
      <span>{t('chat.older')} {chats.map(({ id, title }, index) => (
        <Fragment key={id}>{index > 0 && ', '}<Link to="/chat" search={{ thread: id }} onClick={onLeave}>{title || t('chat.untitled')}</Link></Fragment>
      ))}.</span>
    </p>
  );
}
