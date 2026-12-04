'use client';
import {
  Focus,
  LayoutDashboard,
  LayoutGrid,
  PanelRight,
} from '@tuturuuu/icons';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Separator } from '@tuturuuu/ui/separator';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { usePhoneChrome } from '../phone/use-phone-chrome';
import type { CallLayout } from './call-stage';
import { SegmentedToggle, SegmentedToggleItem } from './segmented-toggle';
import {
  setTileDensity,
  TILE_DENSITIES,
  type TileDensity,
  useTileDensity,
} from './tile-density';

export const CALL_LAYOUTS = ['auto', 'grid', 'spotlight', 'sidebar'] as const;
const LAYOUT_ICONS = {
  auto: LayoutDashboard,
  grid: LayoutGrid,
  spotlight: Focus,
  sidebar: PanelRight,
} as const;

/**
 * Stage layout and tile size in one dialog; each choice applies at once.
 * Tile size shapes the grid, so Spotlight leaves it unavailable, and phones,
 * which fit tiles to the screen, do not offer it.
 */
export function LayoutDialog({
  open,
  onOpenChange,
  layout,
  setLayout,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  layout: CallLayout;
  setLayout: (layout: CallLayout) => void;
}) {
  const t = useTranslations('meet.call');
  const phone = usePhoneChrome();
  const density = useTileDensity();
  const sizeId = useId();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <LocalizedDialogContent className="gap-4 sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('layout')}</DialogTitle>
          <DialogDescription>{t('layout_dialog_hint')}</DialogDescription>
        </DialogHeader>
        <ToggleGroup
          type="single"
          layout="tiles"
          aria-label={t('layout')}
          className="w-full grid-cols-2"
          value={layout}
          onValueChange={(next) => {
            const value = CALL_LAYOUTS.find((entry) => entry === next);
            if (value) setLayout(value);
          }}
        >
          {CALL_LAYOUTS.map((value) => {
            const Icon = LAYOUT_ICONS[value];
            return (
              <ToggleGroupItem
                key={value}
                value={value}
                className="h-11 justify-start gap-2 px-3"
              >
                <Icon className="size-4" />
                {t(`layout_${value}`)}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        {!phone && (
          <>
            <Separator />
            <section aria-labelledby={sizeId} className="grid gap-3">
              <h3 id={sizeId} className="font-medium text-sm">
                {t('tile_size')}
              </h3>
              <SegmentedToggle
                aria-labelledby={sizeId}
                disabled={layout === 'spotlight'}
                value={density}
                onValueChange={(next) => {
                  const value = TILE_DENSITIES.find(
                    (entry): entry is TileDensity => entry === next
                  );
                  if (value) setTileDensity(value);
                }}
              >
                {TILE_DENSITIES.map((value) => (
                  <SegmentedToggleItem key={value} value={value}>
                    {t(`tile_size_${value}`)}
                  </SegmentedToggleItem>
                ))}
              </SegmentedToggle>
            </section>
          </>
        )}
      </LocalizedDialogContent>
    </Dialog>
  );
}
