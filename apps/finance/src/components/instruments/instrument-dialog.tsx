'use client';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { type ReactNode, useRef } from 'react';

/** What was used to open a dialog. From a menu, that is the menu's button. */
function openedFrom() {
  const used = document.activeElement as HTMLElement | null;
  const menu = used?.closest('[role="menu"]');
  return menu
    ? document.getElementById(menu.getAttribute('aria-labelledby') ?? '')
    : used;
}

/**
 * The frame of every dialog on this page. They are opened by buttons elsewhere,
 * which the shared dialog cannot know, so this one gives the focus back itself.
 */
export function InstrumentDialog({
  children,
  className,
  description,
  onOpenChange,
  open,
  title,
}: {
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: ReactNode;
}) {
  const t = useTranslations('finance-instruments');
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={className}
        closeLabel={t('certificate.close')}
        // Without a description there is none to point at.
        {...(description ? {} : { 'aria-describedby': undefined })}
        onOpenAutoFocus={() => {
          opener.current = openedFrom();
        }}
        onCloseAutoFocus={() => opener.current?.focus()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
