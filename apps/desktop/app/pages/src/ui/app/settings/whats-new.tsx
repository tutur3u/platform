import {
  ArrowRight,
  ArrowUpRight,
  CircleArrowUp,
  FlaskConical,
  Sparkles,
  Wrench,
  X,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { useState } from 'react';
import { appName } from '../../../../../src/shared/apps/words';
import {
  type About,
  type Build,
  buildsHere,
  type Card,
  type Change,
  CHANNEL,
  type Channel,
  isCard,
  type Kind,
} from '../../../../../src/shared/news/entries';
import { plainText } from '../../../domain/plain-text';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { AppLogo } from '../../routes/apps/app-logo';
import { InBar } from './in-bar';
import { linkedSettingsPage } from './list';
import { leaveFor, useAppFacts } from './mac-api';
import { withAdded } from './news-added';
import { isMarkdown, NewsText } from './news-text';
import { Screenshot } from './screenshot';
import { byApp, dayTitle, localDay, onlyAbout, timeOf } from './whats-new-days';
import './whats-new.css';

const KIND = {
  new: { icon: Sparkles, colour: 'text-info' },
  better: { icon: CircleArrowUp, colour: 'text-success' },
  fixed: { icon: Wrench, colour: 'text-warning' },
} as const satisfies Record<Kind, unknown>;

const nameOf = (about: About, language: 'en' | 'vi') =>
  about === 'tuturuuu' ? 'Tuturuuu' : appName(about, language);

/** So many apps are named in the overview of a version. */
const MOST_NAMES = 4;

/** How much changed, and in which apps. */
function Overview({ changes }: { changes: readonly Change[] }) {
  const { t, language } = useI18n();
  const number = changes.length;
  const names = [...new Set(changes.map(({ about }) => about))].map((about) =>
    nameOf(about, language)
  );
  if (names.length > MOST_NAMES) return t('whatsNew.manyChanges', { number });
  const apps = new Intl.ListFormat(language).format(names);
  return number === 1
    ? t('whatsNew.oneChange', { apps })
    : t('whatsNew.changes', { number, apps });
}

/**
 * Leads to what changed. Another page of Settings opens here, and all else
 * closes Settings first. After a line it has only an icon, so its name says
 * where it leads.
 */
function Open({ change, isLarge }: { change: Change; isLarge?: boolean }) {
  const { t, language } = useI18n();
  const facts = useAppFacts();
  const { about, open: to } = change;
  const looks = isLarge
    ? ({ size: 'sm', variant: 'secondary', className: 'mt-3' } as const)
    : ({
        size: 'icon',
        variant: 'ghost',
        className: 'ms-1 -my-1 size-6 align-middle text-muted-foreground',
      } as const);
  const named = (app: string) => {
    const name = t('whatsNew.openApp', { app });
    return isLarge
      ? { looks, words: name }
      : { looks: { ...looks, 'aria-label': name, title: name }, words: null };
  };
  if (to?.startsWith('/settings/')) {
    const page = linkedSettingsPage(to);
    if (!page) return null;
    const { looks, words } = named(t(page.name));
    return (
      <Button asChild {...looks}>
        <a href={`#${to}`}>
          {words}
          <ArrowRight aria-hidden="true" />
        </a>
      </Button>
    );
  }
  // The website changes on its own, so only an app with a page here is meant.
  const app =
    to === 'app' &&
    about !== 'tuturuuu' &&
    about !== 'lumen' &&
    facts.data?.apps.includes(about)
      ? about
      : null;
  if (!app && to !== '/apps') return null;
  const own = named(app ? nameOf(app, language) : t('apps.title'));
  return (
    <Button
      type="button"
      {...own.looks}
      onClick={() => void leaveFor(app ? { to: 'app', app } : { to: 'apps' })}
    >
      {own.words}
      <ArrowUpRight aria-hidden="true" />
    </Button>
  );
}

/** All of it, as wide as the page. A click shows it larger. */
function LargePicture({ change }: { change: Card }) {
  const { t, language } = useI18n();
  const picture = {
    pictures: change.pictures,
    alt:
      change.shows?.[language] ??
      t('whatsNew.picture', { app: nameOf(change.about, language) }),
  };
  return (
    <Screenshot
      {...picture}
      className="h-auto w-full"
      within={(image, when) => (
        <Dialog>
          <DialogTrigger asChild>
            <button
              type="button"
              title={t('whatsNew.larger')}
              className={`mt-4 w-full cursor-zoom-in overflow-clip rounded-xl border bg-muted ${when}`}
            >
              {image}
            </button>
          </DialogTrigger>
          <DialogContent
            data-larger-picture=""
            showCloseButton={false}
            className="max-h-[94dvh] w-[94vw] max-w-6xl overflow-auto p-3 pt-12 sm:max-w-6xl"
          >
            <DialogTitle className="sr-only">
              {change.headline[language]}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {plainText(change.text[language])}
            </DialogDescription>
            <DialogClose asChild>
              <Button
                variant="ghost"
                size="icon"
                className="absolute top-2 end-2"
                aria-label={t('whatsNew.close')}
                title={t('whatsNew.close')}
              >
                <X aria-hidden="true" />
              </Button>
            </DialogClose>
            <Screenshot
              {...picture}
              isLarge
              className="h-auto w-full rounded-lg border"
            />
          </DialogContent>
        </Dialog>
      )}
    />
  );
}

/** A change that people should see, with its picture. */
function Feature({ change }: { change: Card }) {
  const { language } = useI18n();
  const { about, picture, text } = change;
  return (
    <article>
      {about !== 'tuturuuu' && (
        <p className="mb-1.5 flex items-center gap-2 text-muted-foreground text-sm">
          <AppLogo app={about} className="size-5" />
          {nameOf(about, language)}
        </p>
      )}
      <h3 className="text-balance font-bold text-xl tracking-tight">
        {change.headline[language]}
      </h3>
      <div className="wrap-anywhere mt-1 max-w-160 text-pretty text-base">
        {/* The picture stands below, so the text leaves out its own one. */}
        <NewsText text={text[language]} change={{ picture, pictures: [] }} />
      </div>
      <Open change={change} isLarge />
      <LargePicture change={change} />
    </article>
  );
}

/** What kind of change it is stands before it, in words. */
function Line({ change }: { change: Change }) {
  const { t, language } = useI18n();
  const { headline, kind } = change;
  const { icon: Icon, colour } = KIND[kind];
  const text = change.text[language];
  return (
    <li
      data-change={change.id}
      className="grid @lg:grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-0.5"
    >
      <span className="flex h-6 items-center gap-1.5 text-muted-foreground text-sm">
        <Icon className={`size-4 shrink-0 ${colour}`} aria-hidden="true" />
        {t(`whatsNew.${kind}`)}
      </span>
      <div className="wrap-anywhere max-w-160 text-pretty text-base">
        {headline && <h4 className="font-semibold">{headline[language]}</h4>}
        <NewsText text={text} change={change} end={<Open change={change} />} />
        {isMarkdown(text) && <Open change={change} isLarge />}
      </div>
    </li>
  );
}

const CHANNELS = {
  stable: 'Stable',
  nightly: 'Nightly',
  canary: 'Canary',
  dev: 'Dev',
} as const satisfies Record<Channel, string>;

function Entry({ build, isRunning }: { build: Build; isRunning: boolean }) {
  const { t, language } = useI18n();
  const { channel, version, number } = build;
  const features = build.changes.filter(isCard);
  const lines = build.changes.filter((change) => !isCard(change));
  const day = build.at && localDay(new Date(build.at));
  const time = day
    ? t('whatsNew.at', {
        day: dayTitle(day, new Date(), language, {
          today: t('whatsNew.today'),
          yesterday: t('whatsNew.yesterday'),
        }),
        time: timeOf(build.at, language),
      })
    : null;
  const name = number
    ? t('whatsNew.versionBuild', { version, number })
    : version || t('whatsNew.thisOne');
  return (
    <li className="border-t pt-10 first:border-t-0 first:pt-0">
      <header>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-bold text-2xl tabular-nums tracking-tight">
            {channel
              ? t('whatsNew.ofChannel', {
                  channel: CHANNELS[channel],
                  build: name,
                })
              : name}
          </h2>
          {isRunning && version && (
            <span className="rounded-full bg-secondary px-2.5 py-0.5 font-medium text-secondary-foreground text-xs">
              {t('whatsNew.running')}
            </span>
          )}
        </div>
        <p className="mt-1 flex flex-wrap gap-x-4 text-muted-foreground text-sm tabular-nums">
          {time && <time dateTime={build.at}>{time}</time>}
          <span>
            <Overview changes={build.changes} />
          </span>
        </p>
      </header>
      {features.length > 0 && (
        <div className="mt-6 space-y-8">
          {features.map((change) => (
            <Feature key={change.id} change={change} />
          ))}
        </div>
      )}
      {byApp(lines).map(([about, changes]) => (
        <section key={about} className="mt-6">
          <h3 className="mb-2 flex items-center gap-2 font-semibold text-base">
            {about !== 'tuturuuu' && <AppLogo app={about} className="size-5" />}
            {nameOf(about, language)}
          </h3>
          <ul className="space-y-2">
            {changes.map((change) => (
              <Line key={change.id} change={change} />
            ))}
          </ul>
        </section>
      ))}
    </li>
  );
}

/** What each build brought, the newest first. */
export function News({ builds: all }: { builds: readonly Build[] }) {
  const { t, language } = useI18n();
  const [about, setAbout] = useState<About | null>(null);
  const [filtered, setFiltered] = useState(false);
  const abouts = [
    ...new Set(
      all.flatMap(({ changes }) => changes.map((change) => change.about))
    ),
  ].sort(
    (one, other) =>
      Number(other === 'tuturuuu') - Number(one === 'tuturuuu') ||
      nameOf(one, language).localeCompare(nameOf(other, language), language)
  );
  return (
    // `relative` keeps the words for screen readers inside what scrolls.
    <div className="@container relative">
      {CHANNEL === 'dev' && (
        <p className="mb-8 flex gap-3 rounded-xl border bg-card p-4 text-pretty text-sm leading-5">
          <FlaskConical
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          {t('whatsNew.trying')}
        </p>
      )}
      {abouts.length > 1 && (
        <InBar>
          <Select
            value={about ?? 'all'}
            onValueChange={(value) => {
              setAbout(abouts.find((it) => it === value) ?? null);
              setFiltered(true);
            }}
          >
            <SelectTrigger
              aria-label={t('whatsNew.filter')}
              className="w-auto max-w-44 gap-2 border-0 bg-transparent shadow-none"
            >
              <SelectValue placeholder={t('whatsNew.all')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('whatsNew.all')}</SelectItem>
              {abouts.map((it) => (
                <SelectItem key={it} value={it}>
                  {nameOf(it, language)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </InBar>
      )}
      <p role="status" className="sr-only">
        {filtered
          ? t('whatsNew.filtered', {
              app: about ? nameOf(about, language) : t('whatsNew.all'),
            })
          : ''}
      </p>
      <ol className="mx-auto max-w-180 space-y-10">
        {onlyAbout(all, about).map((build) => (
          <Entry
            key={`${about ?? 'all'} ${build.at}`}
            build={build}
            isRunning={build.at === all[0]?.at}
          />
        ))}
      </ol>
    </div>
  );
}

/** It is part of the app, so it opens without internet. */
export default function WhatsNew() {
  return <News builds={withAdded(buildsHere())} />;
}
