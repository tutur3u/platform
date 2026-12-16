'use client';
import { ChevronDown, Loader2 } from '@tuturuuu/icons';
import type { PlaygroundLanguage } from '@tuturuuu/types/primitives/playgrounds';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import { WorkbenchDropdown } from './workbench-dropdown';
import { LANGUAGE_LABELS } from './workbench-language';

export { LANGUAGE_LABELS };

/**
 * The room's runtime as one dropdown. Without `onChange` it is plain text,
 * because only hosts change the room's runtime.
 */
export function WorkbenchLanguagePicker({
  language,
  languages,
  onChange,
  pending = false,
  suspended,
}: {
  suspended?: boolean;
  language: PlaygroundLanguage;
  languages: readonly PlaygroundLanguage[];
  onChange?: (language: PlaygroundLanguage) => void;
  pending?: boolean;
}) {
  const t = useTranslations('programmingPlayground');
  if (!onChange)
    return (
      <span
        data-language={language}
        title={t('languageHostOnly')}
        className="inline-flex h-7 shrink-0 items-center px-2 font-semibold text-xs"
      >
        <span className="sr-only">{t('language')}: </span>
        {LANGUAGE_LABELS[language]}
      </span>
    );
  return (
    <>
      <WorkbenchDropdown suspended={suspended}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            data-language={language}
            aria-label={`${t('language')}: ${LANGUAGE_LABELS[language]}`}
            aria-busy={pending}
            disabled={pending}
            className="shrink-0"
          >
            {LANGUAGE_LABELS[language]}
            {pending ? (
              <Loader2
                aria-hidden="true"
                className="size-3.5 animate-spin motion-reduce:animate-none"
              />
            ) : (
              <ChevronDown aria-hidden="true" className="size-3.5" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          onCloseAutoFocus={(event) => {
            // A suspended workbench is hidden, so it must not take focus.
            if (suspended) event.preventDefault();
          }}
        >
          <DropdownMenuRadioGroup
            value={language}
            onValueChange={(value) => {
              if (value !== language) onChange(value as PlaygroundLanguage);
            }}
          >
            {languages.map((value) => (
              <DropdownMenuRadioItem key={value} value={value}>
                {LANGUAGE_LABELS[value]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </WorkbenchDropdown>
      <output className="sr-only">
        {pending ? t('switchingLanguage') : ''}
      </output>
    </>
  );
}
