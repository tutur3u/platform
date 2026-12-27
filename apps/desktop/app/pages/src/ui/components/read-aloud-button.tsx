import { Square, Volume2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import { useCanRead } from '../read-aloud-api';
import { reader, useReading } from '../reader';
import { followWords } from '../reading-words';

/** Reads a message with a voice of this Mac, and stops it. The rest stands in the bar above the question box. Not shown where there are no voices. */
export function ReadAloudButton({ id, text, compact = false, mine = false }: { id: string; text: string; compact?: boolean; /** Beside one's own message. */ mine?: boolean }) {
  const { t } = useI18n();
  const can = useCanRead();
  const key = `${compact ? 'window' : 'page'}:${id}`;
  const reading = useReading()?.key === key;
  // Leaving the message, or a new answer in its place, ends the reading.
  useEffect(() => () => { if (reader.current()?.key === key) reader.stop(); }, [key, text]);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!reading) return;
    const bubble = button.current?.closest('.chat-turn')?.querySelector<HTMLElement>(mine ? '.chat-bubble-mine' : '.chat-parts, .chat-bubble-theirs');
    return bubble ? followWords(bubble) : undefined;
  }, [reading, mine]);
  if (!can) return null;
  const label = t(reading ? 'reading.stop' : 'reading.read');
  const Icon = reading ? Square : Volume2;
  return (
    <Button ref={button} type="button" variant="ghost" size="icon" className={mine ? 'chat-edit size-8' : 'size-8'}
      data-reading={reading || undefined} aria-label={label} title={label} onClick={() => {
        if (reading) reader.stop();
        else if (!reader.start({ key, compact, text })) toast.info(t('reading.nothing'), { position: 'top-center' });
      }}>
      <Icon aria-hidden="true" />
    </Button>
  );
}
