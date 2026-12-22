import { Trash2 } from '@tuturuuu/icons';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../../alert-dialog';
import { Button } from '../../button';
import type { CalendarConnectionsManagerState } from './use-calendar-connections-manager';

/** Deletes a custom calendar once the user has confirmed it by name. */
export function CalendarDeleteButton({
  disabled,
  name,
  onDelete,
  t,
}: {
  disabled?: boolean;
  name: string;
  onDelete: () => void;
  t: CalendarConnectionsManagerState['t'];
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          aria-label={t('calendar_delete_confirm_title', { name })}
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-destructive hover:bg-destructive/10"
          disabled={disabled}
        >
          <Trash2 className="h-3 w-3" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t('calendar_delete_confirm_title', { name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t('calendar_delete_confirm_desc')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={onDelete}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {t('calendar_delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
