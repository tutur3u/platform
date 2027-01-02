'use client';

import { type Editor, useEditorState } from '@tiptap/react';
import {
  Bold,
  Heading,
  ImagePlus,
  Italic,
  Link,
  List,
  ListOrdered,
  Underline,
  Video,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Toggle } from '@tuturuuu/ui/toggle';
import {
  MESSAGE_LIMITS,
  messageLink,
  youTubeVideoId,
} from '@tuturuuu/users-core/lib/message-content';
import { useTranslations } from 'next-intl';
import { type ReactNode, useId, useState } from 'react';
import { insertFile } from './message-extensions';

const Divider = () => <div className="mx-1 h-5 w-px bg-border" />;

/** An address typed without "https://" still counts. */
const addressOf = (value: string) => {
  const text = value.trim();
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/u.test(text)) {
    return messageLink(`mailto:${text}`);
  }
  if (/^[a-z][a-z\d+.-]*:/iu.test(text)) return messageLink(text);
  return text.includes('.') ? messageLink(`https://${text}`) : null;
};

/** A button that opens one address field. */
function AddressButton({
  above,
  disabled,
  icon,
  initial = '',
  invalid,
  label,
  name,
  onApply,
  onRemove,
  pressed = false,
}: {
  above?: (close: () => void) => ReactNode;
  disabled: boolean;
  icon: ReactNode;
  initial?: string;
  invalid: string;
  /** Over the field. */
  label: string;
  /** Of the button. */
  name: string;
  /** Answers whether the address could be used. */
  onApply: (value: string) => boolean;
  onRemove?: () => void;
  pressed?: boolean;
}) {
  const t = useTranslations('parent-portal');
  const field = useId();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [refused, setRefused] = useState(false);
  const close = () => setOpen(false);
  return (
    <Popover
      onOpenChange={(next) => {
        setOpen(next);
        setValue(initial);
        setRefused(false);
      }}
      open={open}
    >
      <PopoverTrigger asChild>
        <Toggle
          aria-label={name}
          disabled={disabled}
          pressed={pressed || open}
          size="sm"
          title={name}
        >
          {icon}
        </Toggle>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-full space-y-4">
        {above?.(close)}
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (onApply(value)) close();
            else setRefused(true);
          }}
        >
          <Label htmlFor={field}>{label}</Label>
          <div className="flex gap-2">
            <Input
              aria-describedby={refused ? `${field}-error` : undefined}
              aria-invalid={refused}
              id={field}
              inputMode="url"
              maxLength={2000}
              onChange={(event) => {
                setValue(event.target.value);
                setRefused(false);
              }}
              value={value}
            />
            <Button disabled={value.trim() === ''} type="submit">
              {t('messages.format.insert')}
            </Button>
          </div>
          {refused && (
            <p
              className="text-destructive text-sm"
              id={`${field}-error`}
              role="alert"
            >
              {invalid}
            </p>
          )}
          {onRemove && (
            <Button
              onClick={() => {
                onRemove();
                close();
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              {t('messages.format.remove_link')}
            </Button>
          )}
        </form>
      </PopoverContent>
    </Popover>
  );
}

export function MessageToolbar({
  counts,
  disabled,
  editor,
  onPick,
}: {
  /** What the message has now. */
  counts: { images: number; videos: number; youtube: number };
  disabled: boolean;
  editor: Editor;
  onPick: (kind: 'image' | 'video') => void;
}) {
  const t = useTranslations('parent-portal');
  const on = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      underline: current.isActive('underline'),
      heading: current.isActive('heading'),
      bullets: current.isActive('bulletList'),
      numbers: current.isActive('orderedList'),
      link: current.getAttributes('link').href as string | undefined,
    }),
  });
  const chain = () => editor.chain().focus();
  const button = (
    name: 'bold' | 'italic' | 'underline' | 'heading' | 'bullets' | 'numbers',
    icon: ReactNode,
    run: () => void
  ) => (
    <Toggle
      aria-label={t(`messages.format.${name}`)}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onPressedChange={run}
      pressed={on[name]}
      size="sm"
      title={t(`messages.format.${name}`)}
    >
      {icon}
    </Toggle>
  );
  const addLink = (value: string) => {
    const href = addressOf(value);
    if (!href) return false;
    if (editor.state.selection.empty && !on.link) {
      chain()
        .insertContent({
          type: 'text',
          text: value.trim(),
          marks: [{ type: 'link', attrs: { href } }],
        })
        .unsetMark('link')
        .run();
    } else {
      chain().extendMarkRange('link').setLink({ href }).run();
    }
    return true;
  };
  return (
    <div
      aria-label={t('messages.format.label')}
      className="flex flex-wrap items-center gap-0.5 border-b p-1"
      role="toolbar"
    >
      {button('bold', <Bold />, () => chain().toggleBold().run())}
      {button('italic', <Italic />, () => chain().toggleItalic().run())}
      {button('underline', <Underline />, () =>
        chain().toggleUnderline().run()
      )}
      <Divider />
      {button('heading', <Heading />, () =>
        chain().toggleHeading({ level: 2 }).run()
      )}
      {button('bullets', <List />, () => chain().toggleBulletList().run())}
      {button('numbers', <ListOrdered />, () =>
        chain().toggleOrderedList().run()
      )}
      <AddressButton
        disabled={disabled}
        icon={<Link />}
        initial={on.link}
        invalid={t('messages.format.bad_link')}
        label={t('messages.format.address')}
        name={t('messages.format.link')}
        onApply={addLink}
        onRemove={
          on.link
            ? () => chain().extendMarkRange('link').unsetLink().run()
            : undefined
        }
        pressed={on.link !== undefined}
      />
      <Divider />
      <Button
        disabled={disabled || counts.images >= MESSAGE_LIMITS.images}
        onClick={() => onPick('image')}
        size="sm"
        variant="ghost"
      >
        <ImagePlus />
        {t('messages.media.image')}
      </Button>
      <AddressButton
        above={(close) => (
          <div className="space-y-2">
            <Button
              className="w-full"
              disabled={counts.videos >= MESSAGE_LIMITS.videos}
              onClick={() => {
                close();
                onPick('video');
              }}
              variant="outline"
            >
              {t('messages.media.pick_video')}
            </Button>
            <p className="text-muted-foreground text-xs">
              {t('messages.media.video_hint')}
            </p>
          </div>
        )}
        disabled={disabled}
        icon={
          <>
            <Video />
            {t('messages.media.video')}
          </>
        }
        invalid={t(
          counts.youtube >= MESSAGE_LIMITS.youtube
            ? 'messages.media.youtube_limit'
            : 'messages.media.bad_youtube'
        )}
        label={t('messages.media.youtube')}
        name={t('messages.media.video')}
        onApply={(value) => {
          const videoId = youTubeVideoId(value);
          if (!videoId || counts.youtube >= MESSAGE_LIMITS.youtube) {
            return false;
          }
          insertFile(editor, { type: 'youtube', attrs: { videoId } });
          return true;
        }}
      />
    </div>
  );
}
