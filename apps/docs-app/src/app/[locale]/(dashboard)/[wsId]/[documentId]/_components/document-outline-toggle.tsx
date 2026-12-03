'use client';

import { TableOfContents } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DocumentOutline } from './document-outline';
import type { OutlineHeading } from './document-outline-model';

/** The outline on screens too narrow for the rail. */
export function DocumentOutlineToggle({
  headings,
  active,
  onSelect,
}: {
  headings: OutlineHeading[];
  active: number;
  onSelect: (heading: OutlineHeading) => void;
}) {
  const t = useTranslations('docs-editor');
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 pointer-coarse:size-11 xl:hidden"
          aria-label={t('outline')}
        >
          <TableOfContents className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-96 w-72 overflow-y-auto">
        <DocumentOutline
          headings={headings}
          active={active}
          onSelect={(heading) => {
            setOpen(false);
            onSelect(heading);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
