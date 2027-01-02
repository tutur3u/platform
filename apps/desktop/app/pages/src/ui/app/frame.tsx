import { useHotkey } from '@tanstack/react-hotkeys';
import { useRouter } from '@tanstack/react-router';
import { Compass, Menu, Plus, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@tuturuuu/ui/sheet';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { appIn, needsNewDocument } from '../../../../src/shared/apps/apart';
import { nameHere } from '../../../../src/shared/apps/words';
import { TEAM_HERE } from '../../../../src/shared/team/screens';
import { ShellSidebar, switchSidebar } from '../components/shell-sidebar';
import { SidebarHeader } from '../components/sidebar-parts';
import { useI18n } from '../i18n';
import { AppsPage } from '../routes/apps';
import { AppLogo } from '../routes/apps/app-logo';
import { AppSignIn } from '../routes/apps/app-sign-in';
import { OwnHomePage } from '../routes/own-home';
import { isMac, PlacedPage, usePlaceHere } from '../places/here';
import { TeamPage } from '../routes/team/lazy';
import { Boundary, Message } from './boundary';
import { APP_PAGES } from './pages';
import { usePlace } from './place';
import { isInSide } from './side';
import { RegisterCommand, type TitleCommand, TitleSlot } from './title-actions';
import { viewOf } from './views';

/** What this document was loaded for. The main process has noted the same, and answers for nothing else. */
const LOADED_FOR = appIn(location.href);

const NotificationsView = lazy(() =>
  import('../routes/notifications').then((it) => ({
    default: it.NotificationsView,
  }))
);

/** Shown for a moment while the other app loads. If it does not come, the person can ask again. */
function OtherDocument({ place }: { place: string }) {
  const { t } = useI18n();
  const { history } = useRouter();
  const [isLate, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 1_500);
    return () => clearTimeout(timer);
  }, []);
  // The main process hears of the same address once more, and tries again.
  const again = () => history.replace(place);
  return (
    <div className="flex h-full bg-background text-foreground">
      {isLate && (
        <Message
          icon={TriangleAlert}
          title={t('frame.failed')}
          hint={t('frame.failedHint')}
        >
          <Button className="mt-2" onClick={again}>
            {t('frame.again')}
          </Button>
        </Message>
      )}
    </div>
  );
}

/** The column of the open app and its page. The bar of apps stands left of it and belongs to the window. */
export function Frame() {
  const { t, language } = useI18n();
  const place = usePlace();
  const [app, second, third] = place;
  const [peek, setPeek] = useState(false);
  const [open, setOpen] = useState(false);
  const [command, setCommand] = useState<TitleCommand | null>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // In a formatted text the same keys make it bold. In a plain field, such as the message in Chat, they
  // fold the column. A page that has used them itself keeps them.
  useHotkey(
    'Mod+B',
    (event) => {
      if (event.defaultPrevented) return;
      if (event.target instanceof HTMLElement && event.target.isContentEditable)
        return;
      event.preventDefault();
      switchSidebar();
    },
    { ignoreInputs: false, preventDefault: false, stopPropagation: false }
  );

  const entry = APP_PAGES.find((one) => one.app === app);
  const view = entry && viewOf(entry);
  // The list in the column is that of this Mac.
  const { here, again: askAgain } = usePlaceHere(entry?.app);
  const isHere = isMac(here);
  const hasColumn = isHere && !(entry && isInSide(entry.app));
  const Column = hasColumn ? view?.Column : undefined;
  const destination = entry?.app === 'chat' ? 'lumen' : entry?.app;
  const title = destination
    ? nameHere(destination, language)
    : app === 'home'
      ? t('ownHome.title')
      : app === 'apps'
        ? t('apps.title')
        : app === 'team'
          ? t('team.title')
          : app === 'notifications'
            ? t('notifications.title')
            : '';
  useEffect(() => {
    document.title = title;
  }, [title]);

  const page = view && entry ? (
    isHere ? (
      <view.Page />
    ) : (
      <PlacedPage app={entry.app} here={here} again={askAgain} />
    )
  ) : app === 'home' ? (
    <OwnHomePage />
  ) : app === 'notifications' ? (
    <NotificationsView />
  ) : app === 'apps' ? (
    second && third === 'sign-in' ? (
      <AppSignIn appId={second} />
    ) : (
      <AppsPage />
    )
  ) : TEAM_HERE && app === 'team' ? (
    <TeamPage />
  ) : (
    <Message
      icon={Compass}
      title={t('frame.missing')}
      hint={t('frame.missingHint')}
    />
  );
  const close = () => {
    setOpen(false);
    setPeek(false);
  };
  const column = (compact: boolean) =>
    Column && (
      <div className="flex h-full flex-col gap-3 overflow-y-auto p-3">
        <SidebarHeader
          compact={compact}
          title={title}
          mark={destination && <AppLogo app={destination} className="size-6" />}
        />
        <Suspense fallback={null}>
          <Column compact={compact} onOpened={close} />
        </Suspense>
      </div>
    );

  // The main process loads the page again there. Until then, nothing of the other app is drawn.
  const address = `/${place.join('/')}`;
  if (needsNewDocument(LOADED_FOR, appIn(`#${address}`)))
    return <OtherDocument place={address} />;

  return (
    <div className="flex h-full min-h-0 overflow-x-clip bg-background text-foreground">
      {Column && (
        <ShellSidebar render={column} peek={peek} onPeekChange={setPeek} />
      )}
      {Column && (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            side="left"
            className="w-72 p-0"
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              button.current?.focus({ preventScroll: true });
            }}
          >
            <SheetTitle className="sr-only">{title}</SheetTitle>
            {open && column(false)}
          </SheetContent>
        </Sheet>
      )}
      <div data-shell-page="" className="flex min-w-0 flex-1 flex-col">
        <header
          data-app-title=""
          className="flex h-[var(--top-room,52px)] shrink-0 items-center gap-2 border-b px-4"
          // One pixel of the screen at every zoom, like the sidebar's line.
          style={{ borderBottomWidth: 'var(--top-line, 1px)' }}
        >
          {Column && (
            <Button
              ref={button}
              className="md:hidden"
              variant="ghost"
              size="icon"
              aria-label={t('frame.menu')}
              onClick={() => setOpen(true)}
            >
              <Menu />
            </Button>
          )}
          <span className="truncate font-semibold">{title || 'Tuturuuu'}</span>
          <div
            ref={setSlot}
            className="flex min-w-0 flex-1 items-center justify-end"
          />
          {command && (
            <Button
              variant="ghost"
              size="sm"
              className="max-w-1/2"
              disabled={command.disabled}
              onClick={command.run}
            >
              <Plus aria-hidden="true" />
              <span className="truncate">{command.label}</span>
            </Button>
          )}
        </header>
        {/* `relative`: a hidden text far down the page belongs to this area. Otherwise it makes the whole document taller. */}
        <main
          data-shell={app}
          className="relative flex min-h-0 flex-1 flex-col overflow-auto"
        >
          <Boundary
            key={app}
            failed={(again) => (
              <Message
                icon={TriangleAlert}
                title={t('frame.failed')}
                hint={t('frame.failedHint')}
              >
                <Button className="mt-2" onClick={again}>
                  {t('frame.again')}
                </Button>
              </Message>
            )}
          >
            <TitleSlot value={slot}>
              <RegisterCommand value={setCommand}>
                <Suspense fallback={null}>{page}</Suspense>
              </RegisterCommand>
            </TitleSlot>
          </Boundary>
        </main>
      </div>
    </div>
  );
}
