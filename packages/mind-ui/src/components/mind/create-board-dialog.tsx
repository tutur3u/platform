'use client';

import { Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useRef, useState } from 'react';

type Props = {
  creating?: boolean;
  /** Rejects when the board could not be created; the caller reports it. */
  onCreateBoard: (title: string) => Promise<unknown>;
  trigger?: ReactNode;
};

export function CreateBoardDialog({ creating, onCreateBoard, trigger }: Props) {
  const t = useTranslations('mind');
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const submittingRef = useRef(false);

  const submit = async () => {
    const value = title.trim();
    if (!value || submittingRef.current) return;
    submittingRef.current = true;
    try {
      await onCreateBoard(value);
      setTitle('');
      setOpen(false);
    } catch {
      // Keep the dialog and its title so the person can try again.
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button type="button">
            <Plus className="h-4 w-4" />
            {t('actions.createBoard')}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('emptyState.title')}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Input
            autoFocus
            disabled={creating}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('emptyState.placeholder')}
            value={title}
          />
          <DialogFooter>
            <Button disabled={creating || !title.trim()} type="submit">
              {t('actions.createBoard')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
