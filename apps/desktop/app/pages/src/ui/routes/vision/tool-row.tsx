import {
  Goal,
  Grip,
  ImagePlus,
  type LucideIcon,
  Maximize,
  Redo2,
  SlidersHorizontal,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useRef, useSyncExternalStore } from 'react';
import { useI18n } from '../../i18n';
import type { Look } from './use-view';

interface Props {
  isAdding: boolean;
  onFiles: (files: File[]) => void;
  onText: () => void;
  onGoal: () => void;
  /** Missing when there is nothing to do. */
  onUndo?: () => void;
  onRedo?: () => void;
  onDetails?: () => void;
  look: Look;
  hasDots: boolean;
  onDots: () => void;
}

const FILES = '.jpg,.jpeg,.png,.webp,.gif,.heic,.heif';

export function ToolRow({
  isAdding,
  onFiles,
  onText,
  onGoal,
  onUndo,
  onRedo,
  onDetails,
  look,
  hasDots,
  onDots,
}: Props) {
  const { t } = useI18n();
  const percent = useSyncExternalStore(look.watch, look.percent, look.percent);
  const files = useRef<HTMLInputElement>(null);
  const icon = (
    label: string,
    Icon: LucideIcon,
    run?: () => void,
    isOn?: boolean,
    more = ''
  ) => (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className={`size-8 ${isOn ? 'bg-foreground/10' : ''} ${more}`}
      aria-label={label}
      title={label}
      aria-pressed={isOn}
      disabled={!run}
      onClick={run}
    >
      <Icon aria-hidden="true" className="size-4" />
    </Button>
  );
  const add = (
    label: string,
    Icon: LucideIcon,
    run: () => void,
    isOff = false
  ) => (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-8 px-2"
      aria-label={label}
      title={label}
      disabled={isOff}
      onClick={run}
    >
      <Icon aria-hidden="true" className="size-4" />
      <span className="hidden lg:inline">{label}</span>
    </Button>
  );
  const line = (
    <span
      className="mx-0.5 h-5 border-foreground/20 border-l sm:mx-1"
      aria-hidden="true"
    />
  );
  return (
    <div
      role="group"
      aria-label={t('vision.tools')}
      className="absolute bottom-4 left-1/2 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-0.5 rounded-2xl border border-foreground/20 bg-popover p-1 text-popover-foreground shadow-lg"
    >
      {add(
        t('vision.photo'),
        ImagePlus,
        () => files.current?.click(),
        isAdding
      )}
      <input
        ref={files}
        type="file"
        accept={FILES}
        multiple
        hidden
        aria-label={t('vision.photo')}
        onChange={({ currentTarget }) => {
          const chosen = [...(currentTarget.files ?? [])];
          // Without this, the same file could not be chosen again.
          currentTarget.value = '';
          if (chosen.length) onFiles(chosen);
        }}
      />
      {add(t('vision.text'), Type, onText)}
      {add(t('vision.goal'), Goal, onGoal)}
      {line}
      {icon(t('vision.undo'), Undo2, onUndo)}
      {icon(t('vision.redo'), Redo2, onRedo)}
      {line}
      {icon(t('vision.further'), ZoomOut, () => look.step(-1))}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-8 min-w-12 px-1 tabular-nums sm:min-w-14"
        aria-label={t('vision.full', { percent })}
        title={t('vision.full', { percent })}
        onClick={() => look.full()}
      >
        {percent}%
      </Button>
      {icon(t('vision.closer'), ZoomIn, () => look.step(1))}
      {icon(t('vision.fit'), Maximize, () => look.fit())}
      {/* In a narrow window all tools stay in one row without it. */}
      {icon(
        t('vision.dots'),
        Grip,
        onDots,
        hasDots,
        'hidden sm:inline-flex'
      )}
      {line}
      {icon(t('vision.details'), SlidersHorizontal, onDetails)}
    </div>
  );
}
