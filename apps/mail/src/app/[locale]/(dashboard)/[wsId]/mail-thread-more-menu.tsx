'use client';

import { MoreHorizontal } from '@tuturuuu/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { MailIconButton } from './mail-icon-button';
import { useMailPreviewAppearance } from './mail-preview-appearance';

/** The action bar's More menu: what the bar has no room for, then the view. */
export function MailThreadMoreMenu({
  appearance: showAppearance,
  children,
  keepFocus,
}: {
  /** Offers the message theme, which only HTML messages have. */
  appearance: boolean;
  children?: ReactNode;
  /** A popover opened from this menu takes the focus when it closes. */
  keepFocus: boolean;
}) {
  const t = useTranslations('mail');
  const [appearance, setAppearance] = useMailPreviewAppearance();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <MailIconButton aria-label={t('more_actions')} data-mail-bar-more>
          <MoreHorizontal className="size-4" />
        </MailIconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-52 pointer-coarse:[&_[role^=menuitem]]:min-h-11"
        onCloseAutoFocus={(event) => {
          if (keepFocus) event.preventDefault();
        }}
      >
        {children ? <DropdownMenuGroup>{children}</DropdownMenuGroup> : null}
        {showAppearance ? (
          <>
            {children ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>{t('message_appearance')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              onValueChange={(value) =>
                setAppearance(value as typeof appearance)
              }
              value={appearance}
            >
              <DropdownMenuRadioItem value="auto">
                {t('app_theme_view')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark">
                {t('dark_view')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="original">
                {t('original_view')}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
