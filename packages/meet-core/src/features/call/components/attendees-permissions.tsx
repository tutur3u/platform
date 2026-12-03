'use client';
import { SlidersHorizontal } from '@tuturuuu/icons';
import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useLargeRoomLabels } from '../lib/large-room-labels';
import { RoomPermissionToggles } from './room-permission-toggles';

/**
 * The room's media locks and lobby policy behind one button beside the
 * attendee filters, so the list stays about people.
 */
export function AttendeesPermissions({
  settings,
  isHost,
  onSettingsChange,
  onCamerasLockedChange,
}: {
  settings?: MeetRoomSettings;
  isHost: boolean;
  onSettingsChange?: (settings: Partial<MeetRoomSettings>) => void;
  onCamerasLockedChange?: (locked: boolean) => void;
}) {
  const labels = useLargeRoomLabels();
  const label = labels('settings_permissions');
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={label}
              className="size-8 shrink-0 pointer-coarse:size-11"
            >
              <SlidersHorizontal className="size-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        aria-label={label}
        collisionPadding={12}
        className="max-h-[min(36rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1.5rem)] space-y-3 overflow-y-auto"
      >
        <h3 className="font-medium text-sm">{label}</h3>
        <RoomPermissionToggles
          settings={settings}
          isHost={isHost}
          onSettingsChange={onSettingsChange}
          onCamerasLockedChange={onCamerasLockedChange}
        />
      </PopoverContent>
    </Popover>
  );
}
