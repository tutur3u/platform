import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import { answerWholeFolders, leaveWholeFolders, useWholeFolders } from '../lib/whole-folder';

/** Nobody reads a question faster. A click that comes sooner was meant for what stood there before. */
const READ_MS = 500;

/**
 * The question before folders such as Documents are added as a whole: one for all that were chosen together, so that no second
 * click can answer for a folder nobody has read about. The keyboard starts on Cancel.
 */
export function WholeFolder() {
  const { t, language } = useI18n();
  const asked = useWholeFolders();
  // The names stay while the question fades away.
  const last = useRef(asked);
  if (asked) last.current = asked;
  const question = last.current;
  const names = question?.names ?? [];
  const since = useRef(0);
  useEffect(() => { since.current = performance.now(); }, [question?.id]);
  const several = names.length > 1;
  return (
    <AlertDialog key={question?.id} open={asked !== null} onOpenChange={(open) => { if (!open) answerWholeFolders(false); }}>
      <AlertDialogContent onCloseAutoFocus={() => leaveWholeFolders(question)}>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">{several
            ? t('many.wholes', { names: new Intl.ListFormat(language).format(names.map((name) => `“${name}”`)) }) : t('many.whole', { name: names[0] ?? '' })}</AlertDialogTitle>
          <AlertDialogDescription>{t(several ? 'many.wholesNote' : 'many.wholeNote')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={(event) => {
            // A busy page hears of a click later than it was made.
            if (Math.min(event.timeStamp, performance.now()) - since.current < READ_MS) event.preventDefault(); else answerWholeFolders(true);
          }}>{t(several ? 'many.wholesYes' : 'many.wholeYes')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
