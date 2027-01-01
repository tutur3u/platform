import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { useTranslations } from 'next-intl';
import type { useTestLeaveGuard } from './use-test-leave-guard';

/** Asks whether to leave a running test. Escape and "Stay" keep it open. */
export function TestLeaveDialog({
  guard,
}: {
  guard: ReturnType<typeof useTestLeaveGuard>;
}) {
  const t = useTranslations('courses');
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) guard.stay();
      }}
      open={guard.asking}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('leaveTestTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('leaveTestConfirm')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('leaveTestStay')}</AlertDialogCancel>
          <AlertDialogAction onClick={guard.leave}>
            {t('leaveTestLeave')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
