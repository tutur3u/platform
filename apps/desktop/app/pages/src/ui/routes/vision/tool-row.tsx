import {
  Goal,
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
import { useRef } from 'react';
import { useI18n } from '../../i18n';

interface Props {
  isAdding: boolean;
  onFiles: (files: File[]) => void;
  onText: () => void;
  onGoal: () => void;
  /** Missing when there is nothing to do. */
  onUndo?: () => void;
  onRedo?: () => void;
  onDetails?: () => void;
  onCloser?: () => void;
  onFurther?: () => void;
  onWhole: () => void;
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
  onCloser,
  onFurther,
  onWhole,
}: Props) {
  const { t } = useI18n();
  const files = useRef<HTMLInputElement>(null);
  const icon = (label: string, Icon: LucideIcon, run?: () => void) => (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="size-8"
      aria-label={label}
      title={label}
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
      variant="outline"
      disabled={isOff}
      onClick={run}
    >
      <Icon aria-hidden="true" className="size-4" />
      {label}
    </Button>
  );
  return (
    <div
      role="group"
      aria-label={t('vision.tools')}
      className="flex flex-wrap items-center gap-1.5 px-4 py-2"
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
      <span className="mx-1 h-5 border-l" aria-hidden="true" />
      {icon(t('vision.undo'), Undo2, onUndo)}
      {icon(t('vision.redo'), Redo2, onRedo)}
      <span className="ml-auto flex items-center gap-1.5">
        {icon(t('vision.further'), ZoomOut, onFurther)}
        {icon(t('vision.fit'), Maximize, onWhole)}
        {icon(t('vision.closer'), ZoomIn, onCloser)}
        {icon(t('vision.details'), SlidersHorizontal, onDetails)}
      </span>
    </div>
  );
}
