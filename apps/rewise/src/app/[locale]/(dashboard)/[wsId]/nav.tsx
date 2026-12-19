'use client';

import { CirclePlus } from '@tuturuuu/icons';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { Button, buttonVariants } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Separator } from '@tuturuuu/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { isValidTuturuuuEmail } from '@tuturuuu/utils/email/client';
import { cn } from '@tuturuuu/utils/format';
import Link from '@tuturuuu/start-bridge/next/link';
import {
  usePathname,
  useSearchParams,
} from '@tuturuuu/start-bridge/next/navigation';
import { useEffect, useState } from 'react';
import type { NavLink } from '@/components/navigation';
import { PROD_MODE } from '@/constants/common';
import ChatLink from './chat-link';

interface NavProps {
  t: any;
  locale: string;
  basePath: string;
  currentUser: WorkspaceUser | null;
  isCollapsed: boolean;
  links: NavLink[];
  single: boolean;
  className?: string;
  onClick?: () => void;
}

interface GroupedLinks {
  [key: string]: NavLink[];
}

function getDateTag(locale: string, t: any, date: Date): string {
  const now = new Date();
  const diffTime = Math.abs(now.getTime() - date.getTime());
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays === 0) return t('date_helper.today');
  if (diffDays === 1) return t('date_helper.yesterday');
  if (diffDays <= 7) return `${diffDays} ${t('date_helper.days_ago')}`;
  if (diffDays <= 30) return t('date_helper.this_month');
  return date.toLocaleString(locale, { month: 'long', year: 'numeric' });
}

function groupLinksByDate(
  locale: string,
  t: any,
  links: NavLink[],
  configs: {
    showChatName: boolean;
    showFavorites: boolean;
  }
): GroupedLinks {
  return links.reduce((acc: GroupedLinks, link) => {
    if (configs.showFavorites && link.pinned) {
      if (!acc.Favorites) {
        acc.Favorites = [];
      }
      acc.Favorites.push(link);
    } else if (link.createdAt) {
      const dateTag = getDateTag(locale, t, new Date(link.createdAt));
      if (!acc[dateTag]) {
        acc[dateTag] = [];
      }
      acc[dateTag].push(link);
    }
    return acc;
  }, {});
}

export function Nav({
  t,
  locale,
  basePath,
  currentUser,
  links,
  isCollapsed,
  single,
  className,
  onClick,
}: NavProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [urlToLoad, setUrlToLoad] = useState<string>();
  const [configs, setConfigs] = useState({
    showChatName: true,
    showFavorites: true,
  });

  const groupedLinks = groupLinksByDate(locale, t, links, configs);

  useEffect(() => {
    if (urlToLoad && urlToLoad === pathname) setUrlToLoad(undefined);
  }, [pathname, urlToLoad]);

  const renderLink = (
    link: NavLink,
    configs: {
      showChatName: boolean;
      showFavorites: boolean;
    }
  ) => {
    // If the link is disabled, don't render it
    if (link?.disabled && !link.showDisabled) return null;

    // If the link is disabled on production, don't render it
    if (link?.disableOnProduction && PROD_MODE) return null;

    // If the link requires root membership, check if user email ends with @tuturuuu.com
    if (link?.requireRootMember && !isValidTuturuuuEmail(currentUser?.email))
      return null;

    const chatId = searchParams.get('id');

    const isActive = link.aliases
      ? [...link.aliases, link.href].some((href) =>
          chatId
            ? href.endsWith(chatId)
            : link.matchExact
              ? pathname === href
              : pathname?.startsWith(href)
        )
      : chatId
        ? link.href.endsWith(chatId)
        : link.matchExact
          ? pathname === link.href
          : pathname?.startsWith(link.href);

    return isCollapsed ? (
      <Tooltip key={link.href} delayDuration={0}>
        <TooltipTrigger asChild>
          <ChatLink
            single={single}
            isActive={isActive}
            isCollapsed={isCollapsed}
            link={link}
            urlToLoad={urlToLoad}
            onClick={() => {
              if (link.disabled || link.newTab) return;
              setUrlToLoad(link.href.split('?')[0]);
              onClick?.();
            }}
          />
        </TooltipTrigger>
        <TooltipContent
          side="right"
          className="flex items-center gap-4 border bg-background text-foreground"
        >
          <div>
            <div className="font-semibold">
              {configs.showChatName
                ? link.title.replaceAll(/(\*\*)|(^")|("$)/g, '')
                : t('ai_chat.anonymous')}
            </div>
            {link.createdAt && (
              <span className="text-muted-foreground text-sm">
                {new Date(link.createdAt).toLocaleString(locale, {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
              </span>
            )}
          </div>
        </TooltipContent>
      </Tooltip>
    ) : (
      <ChatLink
        key={link.href}
        single={single}
        isActive={isActive}
        isCollapsed={isCollapsed}
        link={link}
        urlToLoad={urlToLoad}
        onClick={() => {
          if (link.disabled || link.newTab) return;
          setUrlToLoad(link.href.split('?')[0]);
          onClick?.();
        }}
        configs={configs}
      />
    );
  };

  return (
    <div
      data-collapsed={isCollapsed}
      className={cn(
        'group flex flex-col gap-3 py-2 data-[collapsed=true]:py-2',
        className
      )}
    >
      <nav
        className={cn(
          'grid px-2 group-data-[collapsed=true]:justify-center group-data-[collapsed=true]:px-2',
          isCollapsed ? 'gap-1' : 'gap-4'
        )}
      >
        {single ? undefined : isCollapsed ? (
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <Link
                href={`${basePath}/new`}
                className="flex items-center justify-start"
                onClick={() => {
                  onClick?.();
                }}
              >
                <Button
                  size="icon"
                  variant="secondary"
                  onClick={onClick}
                  disabled={pathname === basePath && !searchParams.get('id')}
                >
                  <CirclePlus className="h-6 w-6" />
                </Button>
              </Link>
            </TooltipTrigger>
            <TooltipContent
              side="right"
              className="flex items-center gap-4 border bg-background text-foreground"
            >
              <div className="font-semibold">{t('ai_chat.new_chat')}</div>
            </TooltipContent>
          </Tooltip>
        ) : (
          <Link
            href={`${basePath}/new`}
            className={cn(
              buttonVariants({ variant: 'secondary' }),
              'h-9 w-full justify-start gap-2 rounded-lg px-3 shadow-none',
              pathname === basePath &&
                !searchParams.get('id') &&
                'pointer-events-none opacity-50'
            )}
            aria-disabled={pathname === basePath && !searchParams.get('id')}
            onClick={() => {
              onClick?.();
            }}
          >
            <CirclePlus className="size-4" />
            <span>{t('ai_chat.new_chat')}</span>
          </Link>
        )}

        {single ? (
          <div className="grid gap-1">
            {links.map((link) => renderLink(link, configs))}
          </div>
        ) : (
          <>
            {links.length === 0 || (
              <>
                <Separator className="my-1" />
                <div className="grid gap-0.5 rounded-lg bg-foreground/3 p-1">
                  <label
                    htmlFor="show-chat-name"
                    className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm transition-colors hover:bg-foreground/5"
                  >
                    <Checkbox
                      id="show-chat-name"
                      checked={configs.showChatName}
                      onCheckedChange={(checked) =>
                        setConfigs((prev) => ({
                          ...prev,
                          showChatName: Boolean(checked),
                        }))
                      }
                    />
                    <span className="line-clamp-1 font-medium">
                      {t('ai_chat.show_chat_name')}
                    </span>
                  </label>
                  <label
                    htmlFor="show-favorites"
                    className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm transition-colors hover:bg-foreground/5"
                  >
                    <Checkbox
                      id="show-favorites"
                      checked={configs.showFavorites}
                      onCheckedChange={(checked) =>
                        setConfigs((prev) => ({
                          ...prev,
                          showFavorites: Boolean(checked),
                        }))
                      }
                    />
                    <span className="line-clamp-1 font-medium">
                      {t('ai_chat.show_favorites')}
                    </span>
                  </label>
                </div>
              </>
            )}

            <Separator className="my-1" />

            <div className="grid gap-4 pt-1">
              {configs.showFavorites &&
                Object.entries(groupedLinks).map(([dateTag, dateLinks]) => {
                  if (dateTag === 'Favorites') {
                    return (
                      <div key={dateTag} className="grid gap-4">
                        <div>
                          {!isCollapsed && (
                            <div className="mb-2 font-semibold text-muted-foreground text-sm">
                              {dateTag.charAt(0).toUpperCase() +
                                dateTag.slice(1)}
                            </div>
                          )}
                          <div className="grid gap-1">
                            {dateLinks.map((link) => renderLink(link, configs))}
                          </div>
                        </div>
                        <Separator />
                      </div>
                    );
                  }
                  return null;
                })}
              {links.length === 0 ? (
                <div className="flex items-center justify-center py-4 text-center text-muted-foreground text-sm">
                  {t('ai_chat.no_chats_yet')}
                </div>
              ) : (
                Object.entries(groupedLinks).map(([dateTag, dateLinks]) => {
                  if (!configs.showFavorites || dateTag !== 'Favorites') {
                    return (
                      <div key={dateTag}>
                        {!isCollapsed && (
                          <div className="mb-2 font-semibold text-muted-foreground text-sm">
                            {dateTag.charAt(0).toUpperCase() + dateTag.slice(1)}
                          </div>
                        )}
                        <div className="grid gap-1">
                          {dateLinks.map((link) => renderLink(link, configs))}
                        </div>
                      </div>
                    );
                  }
                  return null;
                })
              )}
            </div>
          </>
        )}
      </nav>
    </div>
  );
}
