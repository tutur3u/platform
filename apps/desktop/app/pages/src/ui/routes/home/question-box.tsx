import { Sparkles } from '@tuturuuu/icons/lucide';
import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { openBubble, useBubble, watchQuestionBox } from '../../bubble';
import { useI18n } from '../../i18n';

/** The field has to be there and hold the keyboard before the pressed letter arrives, and while a phone still allows its keyboard to open. */
const open = () => flushSync(() => openBubble());

/**
 * Grows into the large chat. It shows what is written there but not sent, so there is one draft and one place to go on
 * with it. The round button does the same, so it stays away while this is in view.
 */
export function QuestionBox() {
  const { t } = useI18n();
  const { draft, large } = useBubble();
  const words = draft.trim();
  const box = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => watchQuestionBox(box.current!), []);
  return (
    <button ref={box} type="button" aria-haspopup="dialog" aria-expanded={Boolean(large)} onClick={open}
      onKeyDown={(event) => {
        // Writing can start right here. Space and Enter press the button.
        if (event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey) open();
      }}
      className="flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3.5 text-left text-muted-foreground transition-colors hover:border-ring">
      <Sparkles aria-hidden="true" className="size-4 shrink-0" />
      <span className={words ? 'sr-only' : ''}>{t('bubble.placeholder')}</span>
      {words && <span className="min-w-0 truncate text-foreground">{words}</span>}
    </button>
  );
}
