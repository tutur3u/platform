'use client';

import { PanelLeft } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@tuturuuu/ui/sheet';
import { useTranslations } from 'next-intl';
import { type ComponentProps, useState } from 'react';
import { WikiSpaceTree } from './wiki-space-tree';

/** Phone and tablet page tree: the same tree in a left drawer. */
export function WikiSpaceDrawer({
  spaceTitle,
  ...tree
}: { spaceTitle: string } & ComponentProps<typeof WikiSpaceTree>) {
  const t = useTranslations('wiki.space');
  const [open, setOpen] = useState(false);
  return (
    <Sheet onOpenChange={setOpen} open={open}>
      <SheetTrigger asChild>
        {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
        <Button className="gap-2" size="sm" variant="outline">
          <PanelLeft aria-hidden className="size-4" />
          {t('pages')}
        </Button>
      </SheetTrigger>
      <SheetContent className="w-72 overflow-y-auto p-3" side="left">
        <SheetHeader className="px-1">
          <SheetTitle>{spaceTitle}</SheetTitle>
          <SheetDescription className="sr-only">{t('pages')}</SheetDescription>
        </SheetHeader>
        <div
          onClickCapture={(event) => {
            if ((event.target as HTMLElement).closest('a')) setOpen(false);
          }}
        >
          <WikiSpaceTree {...tree} onNavigate={() => setOpen(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
