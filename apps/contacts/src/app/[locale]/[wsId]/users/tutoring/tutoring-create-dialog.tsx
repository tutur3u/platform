'use client';

import type { WorkspaceBasicUserRecord } from '@tuturuuu/internal-api';
import type { TutoringPolicy } from '@tuturuuu/internal-api/tutoring-policy';
import type { UserGroup } from '@tuturuuu/types/primitives/UserGroup';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { TutoringCreateCard } from './tutoring-create-card';
import type { TutoringFormValues } from './tutoring-types';

interface Props {
  form: TutoringFormValues;
  groups: UserGroup[];
  /** Class tag names, loaded only when the policy has a tag exclusion rule. */
  groupTags?: ReadonlyMap<string, readonly string[]>;
  isSubmitting: boolean;
  onChange: (next: TutoringFormValues) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
  policy: TutoringPolicy;
  students: WorkspaceBasicUserRecord[];
  wsId: string;
}

/**
 * Lives outside the tabs so it opens over whichever tab asked for it. Opening
 * it must not change the address: the page can reload for a new address, and
 * that would close the window and drop the draft.
 */
export function TutoringCreateDialog({ onOpenChange, open, ...card }: Props) {
  const t = useTranslations('ws-tutoring');

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t('create_session')}</DialogTitle>
          <DialogDescription>{t('create_description')}</DialogDescription>
        </DialogHeader>
        <TutoringCreateCard {...card} />
      </DialogContent>
    </Dialog>
  );
}
