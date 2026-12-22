'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from '@tuturuuu/icons';
import {
  type TutoringSessionRecord,
  updateTutoringSession,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { tutoringConflictNotice } from './tutoring-errors';
import { TutoringTeacherPicker } from './tutoring-teacher-picker';
import { getDisplayName } from './tutoring-types';

/** Mount with `key={session.id}` so each session starts from its own teacher. */
export function TutoringChangeTeacherDialog({
  onClose,
  session,
  wsId,
}: {
  onClose: () => void;
  session: TutoringSessionRecord;
  wsId: string;
}) {
  const t = useTranslations('ws-tutoring');
  const tCommon = useTranslations('common');
  const queryClient = useQueryClient();
  const currentTeacherId = session.teacher_user_id ?? '';
  const [teacherUserId, setTeacherUserId] = useState(currentTeacherId);

  const changeTeacher = useMutation({
    mutationFn: () =>
      updateTutoringSession(wsId, session.id, { teacherUserId }),
    onSuccess: () => {
      toast.success(t('teacher_changed'));
      onClose();
      for (const key of ['tutoring-sessions', 'tutoring-payroll']) {
        void queryClient.invalidateQueries({ queryKey: [key, wsId] });
      }
    },
    onError: (error) => {
      const conflict = tutoringConflictNotice(error, []);
      if (!conflict) {
        toast.error(t('teacher_change_failed'));
        return;
      }
      toast.error(
        t(
          conflict.conflictType === 'teacher'
            ? 'conflict_existing_teacher'
            : 'conflict_existing_student',
          {
            session: t('conflict_session_label_unnumbered', {
              date: conflict.date,
              duration: conflict.duration,
              time: conflict.time,
            }),
          }
        )
      );
    },
  });

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && !changeTeacher.isPending) onClose();
      }}
      open
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('change_teacher')}</DialogTitle>
          <DialogDescription>
            {getDisplayName(session.student)} · {session.session_date} ·{' '}
            {session.start_time.slice(0, 5)}
          </DialogDescription>
        </DialogHeader>
        <TutoringTeacherPicker
          disabled={changeTeacher.isPending}
          knownOptions={
            session.teacher
              ? [
                  {
                    value: currentTeacherId,
                    label: getDisplayName(session.teacher),
                  },
                ]
              : []
          }
          onChange={setTeacherUserId}
          value={teacherUserId}
          wsId={wsId}
        />
        <DialogFooter>
          <Button
            disabled={changeTeacher.isPending}
            onClick={onClose}
            variant="outline"
          >
            {tCommon('cancel')}
          </Button>
          <Button
            disabled={
              changeTeacher.isPending ||
              !teacherUserId ||
              teacherUserId === currentTeacherId
            }
            onClick={() => changeTeacher.mutate()}
          >
            {changeTeacher.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : null}
            {t('change_teacher')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
