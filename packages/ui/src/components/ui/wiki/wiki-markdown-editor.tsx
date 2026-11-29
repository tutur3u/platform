'use client';

import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, useDeferredValue, useRef, useState } from 'react';
import { toast } from '../sonner';
import { ToggleGroup, ToggleGroupItem } from '../toggle-group';
import {
  applyWikiEditorCommand,
  type WikiEditorCommand,
} from './wiki-editor-commands';
import {
  useWikiEditorText,
  useWikiImageUpload,
  useWikiLinkPickerState,
} from './wiki-editor-hooks';
import { WikiEditorToolbar } from './wiki-editor-toolbar';
import { type WikiLinkSearch, WikiLinkPicker } from './wiki-link-picker';
import { rewriteWikiMarkdown, type WikiMarkdownProps } from './wiki-markdown';
import { WikiMarkdownView } from './wiki-markdown-view';

type Mode = 'split' | 'source' | 'preview';
const shortcuts: Record<string, WikiEditorCommand> = {
  b: 'bold',
  i: 'italic',
  k: 'link',
};

export interface WikiMarkdownEditorProps extends Pick<
  WikiMarkdownProps,
  'spaceSlug' | 'hrefForPage' | 'internalPrefixes'
> {
  value: string;
  onChange: (value: string) => void;
  /** Enables the `[[` page picker. */
  searchPages?: WikiLinkSearch;
  /** Enables image upload (toolbar, paste); resolves to the stored URL. */
  onUploadImage?: (file: File) => Promise<{ url: string }>;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function WikiMarkdownEditor({
  value,
  onChange,
  searchPages,
  onUploadImage,
  disabled,
  id,
  className,
  spaceSlug,
  hrefForPage,
  internalPrefixes,
}: WikiMarkdownEditorProps) {
  const t = useTranslations('wiki.editor');
  const [mode, setMode] = useState<Mode>('split');
  const text = useWikiEditorText(value, onChange);
  const picker = useWikiLinkPickerState(text, Boolean(searchPages));
  const image = useWikiImageUpload(text, onUploadImage, () =>
    toast.error(t('upload_failed'))
  );
  const fileInput = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(value);
  const preview = rewriteWikiMarkdown(deferred, spaceSlug, hrefForPage);

  const runCommand = (command: WikiEditorCommand) =>
    text.commit(
      applyWikiEditorCommand(text.selection(), command, {
        text: t('placeholder_text'),
        url: 'https://',
        column: t('placeholder_column'),
      })
    );

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const command = shortcuts[event.key.toLowerCase()];
    if ((event.metaKey || event.ctrlKey) && command) {
      event.preventDefault();
      runCommand(command);
    }
  };

  return (
    <div
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-lg border bg-card',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-y-1 border-b">
        <div className="min-w-0 flex-1">
          <WikiEditorToolbar
            disabled={disabled || mode === 'preview'}
            onCommand={runCommand}
            onImage={
              onUploadImage && !image.uploading
                ? () => fileInput.current?.click()
                : undefined
            }
            onWikiLink={searchPages ? picker.start : undefined}
          />
        </div>
        <ToggleGroup
          aria-label={t('mode_label')}
          className="px-2 py-1"
          onValueChange={(next) => next && setMode(next as Mode)}
          size="sm"
          type="single"
          value={mode}
          variant="outline"
        >
          <ToggleGroupItem className="hidden md:inline-flex" value="split">
            {t('mode_split')}
          </ToggleGroupItem>
          <ToggleGroupItem value="source">{t('mode_source')}</ToggleGroupItem>
          <ToggleGroupItem value="preview">{t('mode_preview')}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div
        className={cn(
          'grid min-h-[60vh] flex-1',
          mode === 'split' && 'md:grid-cols-2'
        )}
      >
        <textarea
          aria-label={t('source_label')}
          className={cn(
            'min-h-[60vh] w-full resize-none bg-transparent p-4 font-mono text-sm leading-6 outline-none placeholder:text-muted-foreground',
            mode === 'preview' && 'hidden',
            mode === 'split' && 'md:border-e'
          )}
          disabled={disabled}
          id={id}
          onChange={(event) => {
            text.update(event.target.value);
            picker.detect(event.target.value, event.target.selectionStart);
          }}
          onKeyDown={handleKeyDown}
          onPaste={(event) => {
            const file = [...event.clipboardData.files].find((item) =>
              item.type.startsWith('image/')
            );
            if (!file || !onUploadImage) return;
            event.preventDefault();
            void image.upload(file);
          }}
          placeholder={t('source_placeholder')}
          ref={text.textarea}
          spellCheck
          value={value}
        />
        <section
          aria-label={t('preview_label')}
          className={cn(
            'min-w-0 overflow-y-auto p-4',
            mode === 'source' && 'hidden',
            mode === 'split' && 'hidden md:block'
          )}
        >
          {preview.trim() ? (
            <WikiMarkdownView
              internalPrefixes={internalPrefixes}
              markdown={preview}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              {t('preview_empty')}
            </p>
          )}
        </section>
      </div>
      <input
        accept="image/png,image/jpeg,image/webp"
        aria-label={t('toolbar.image')}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void image.upload(file);
        }}
        ref={fileInput}
        type="file"
      />
      {searchPages && (
        <WikiLinkPicker
          onOpenChange={(open) => !open && picker.close()}
          onPick={picker.pick}
          onQueryChange={picker.setQuery}
          open={picker.open}
          query={picker.query}
          searchPages={searchPages}
        />
      )}
    </div>
  );
}
