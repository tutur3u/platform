import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight, Archive, BarChart3, CheckCircle2, Circle, Cloud, Compass, FileUp, History, Laptop, type LucideIcon, MessageSquareText, Palette, Play, Search, ShieldCheck, Sparkles,
  Waypoints, Zap,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ARTICLES, type Article, type ArticleLink } from '../../guide/articles';
import { parts, plain, type Words } from '../../guide/text';
import { setupQuery } from '../guide-api';
import { useI18n } from '../i18n';
import { matchesSearch } from '../lib/settings-search';
import { useSettingsNavigation } from '../settings-navigation';
import { DocumentationLink } from './documentation-link';
import { useGuide } from './guide-provider';
import { GuidePicture } from './guide-picture';
import { Page } from './page';
import { showPart } from './settings-section';
import { ShortcutsSection } from './shortcuts-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const ICONS: Record<Article['icon'], LucideIcon> = {
  start: Play, around: Compass, computer: Laptop, cloud: Cloud, import: FileUp, sources: MessageSquareText, window: Sparkles, look: Palette, graph: Waypoints, time: History,
  privacy: ShieldCheck, autopilot: Zap, usage: BarChart3, backup: Archive,
};
const WORDS = {
  clear: { en: 'Clear search', vi: 'Xóa tìm kiếm' },
  points: { en: 'Good to know', vi: 'Nên biết' },
} satisfies Record<string, Words>;

/** How Lumen works, the first steps, and its keyboard shortcuts. */
export function GuideView({ part }: { part?: string }) {
  const { t, language } = useI18n();
  const guide = useGuide();
  const settings = useSettingsNavigation();
  const setupState = useQuery(setupQuery);
  const setup = setupState.data;
  const settled = !setupState.isPending;
  useEffect(() => { if (settled && part === 'shortcuts') showPart(part); }, [part, settled]);
  const [q, setQuery] = useState('');
  const articles = ARTICLES.filter(({ title, lead, steps = [], points = [] }) =>
    matchesSearch(q, ...[title, lead, ...steps, ...points].map((words) => plain(words[language], t))));
  const article = articles.find((item) => item.id === part) ?? articles[0];
  // An article opened by its address or by a link is below the first steps. One chosen in the list is already in view.
  const chosen = useRef(false);
  const linked = ARTICLES.some((item) => item.id === part);
  useEffect(() => {
    if (settled && linked && !chosen.current) showPart('guide-article');
    chosen.current = false;
  }, [part, linked, settled]);
  const select = (id: string) => { chosen.current = id !== part; settings.open('guide', id); };
  return (
    <Page className="space-y-5">
      <header className="space-y-4 rounded-2xl border bg-gradient-to-br from-primary/10 to-card p-5">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => guide.tour()}><Play aria-hidden="true" />{t('guide.tour')}</Button>
          <DocumentationLink />
          <Button size="sm" variant="outline" onClick={() => showPart('shortcuts')}>{t('guide.shortcuts')}</Button>
          <Button size="sm" variant="outline" onClick={() => guide.setup()}>{t('guide.setup')}</Button>
          {setup?.scenario && setup.collection && <Button size="sm" variant="outline"
            onClick={() => guide.scenarioTour(setup.scenario!, setup.collection!)}>{t('guide.scenarioTour')}</Button>}
          <Button asChild size="sm" variant="outline"><Link to="/benchmark">{t('bench.title')}</Link></Button>
        </div>
        <GettingStartedChecklist />
      </header>
      <div className="grid items-start gap-4 md:grid-cols-[minmax(13rem,32%)_minmax(0,1fr)]">
        <nav aria-label={t('guide.title')} className="space-y-3">
          <div className="flex items-center gap-2">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Input type="search" value={q} onChange={(event) => setQuery(event.target.value)} aria-label={t('guide.search')} placeholder={t('app.find')} />
          </div>
          {article && <div className="md:hidden">
            <Select value={article.id} onValueChange={select}>
              <SelectTrigger className="w-full" aria-label={t('guide.article')}><SelectValue /></SelectTrigger>
              <SelectContent>{articles.map((item) => <SelectItem key={item.id} value={item.id}>{item.title[language]}</SelectItem>)}</SelectContent>
            </Select>
          </div>}
          <div className="hidden space-y-1 md:block">
            {articles.map((item) => {
              const Icon = ICONS[item.icon];
              return <button key={item.id} type="button" aria-current={article?.id === item.id ? 'page' : undefined}
                onClick={() => select(item.id)}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-muted aria-[current=page]:bg-primary/10 aria-[current=page]:font-semibold">
                <Icon className="size-4 shrink-0" aria-hidden="true" />{item.title[language]}
              </button>;
            })}
          </div>
        </nav>
        {article ? <article id="guide-article" className="min-w-0 scroll-mt-4 space-y-5 rounded-2xl border bg-card p-5 md:p-7">
          <header className="max-w-3xl space-y-1.5">
            <h2 aria-live="polite" className="font-semibold text-xl">{article.title[language]}</h2>
            <p className="text-muted-foreground"><Named words={article.lead} /></p>
          </header>
          {article.picture && <GuidePicture picture={article.picture} />}
          {article.steps && <ol className="max-w-3xl space-y-3">
            {article.steps.map((step, index) => <li key={step.en} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-xs" aria-hidden="true">{index + 1}</span>
              <span className="min-w-0 leading-6"><Named words={step} /></span>
            </li>)}
          </ol>}
          {article.points && <section className="max-w-3xl space-y-2">
            {article.steps && <h3 className="font-semibold text-sm">{WORDS.points[language]}</h3>}
            <ul className="list-disc space-y-2 pl-5 text-sm leading-6 marker:text-muted-foreground">
              {article.points.map((point) => <li key={point.en}><Named words={point} /></li>)}
            </ul>
          </section>}
          <div className="flex flex-wrap gap-2 border-t pt-4">
            {article.links.map((link) => <GuideLink key={'article' in link ? link.article : link.label} link={link} />)}
            {article.doc && <DocumentationLink page={article.doc} />}
          </div>
        </article> : <div className="rounded-xl border border-dashed p-6 text-center">
          <p role="status" className="mb-3 text-muted-foreground">{t('guide.empty')}</p>
          <Button variant="outline" onClick={() => setQuery('')}>{WORDS.clear[language]}</Button>
        </div>}
      </div>
      <ShortcutsSection />
    </Page>
  );
}

/** A text of the guide, with the names of buttons and pages in bold. */
function Named({ words }: { words: Words }) {
  const { t, language } = useI18n();
  return parts(words[language], t).map((part, index) => part.name ? <strong key={index} className="font-semibold text-foreground">{part.text}</strong> : part.text);
}

function GuideLink({ link }: { link: ArticleLink }) {
  const { t, language } = useI18n();
  const guide = useGuide();
  const settings = useSettingsNavigation();
  const navigate = useNavigate();
  function open() {
    if ('article' in link) settings.open('guide', link.article);
    else if ('settings' in link) settings.open(link.settings, link.part);
    else if ('to' in link) void (link.to === '/explorer' ? navigate({ to: link.to, search: { add: link.add } }) : navigate({ to: link.to }));
    else if (link.action === 'tour') guide.tour();
    else guide.setup();
  }
  return <Button variant="outline" size="sm" onClick={open}><ArrowUpRight aria-hidden="true" />
    {'article' in link ? ARTICLES.find((item) => item.id === link.article)?.title[language] : t(link.label)}
  </Button>;
}

/** What is left of the first steps, on Home and in the Guide. Gone once all are done. */
export function GettingStartedChecklist({ compact }: { compact?: boolean }) {
  const { t } = useI18n();
  const guide = useGuide();
  const settings = useSettingsNavigation();
  const status = useQuery(setupQuery).data;
  if (!status) return null;
  const steps = [
    { label: t('guide.addStep'), done: status.data, path: 'import' },
    { label: t('guide.modelStep'), done: status.model, path: 'embeddings' },
    { label: t('guide.chatStep'), done: status.chat, path: 'chat' },
  ];
  if (steps.every((item) => item.done)) return null;
  return <section className="space-y-3 rounded-xl border bg-card p-3 sm:px-5">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-auto font-semibold text-sm">{t('guide.checklist')}</h2>
      {steps.map((item) => <Button variant="ghost" size="sm" key={item.path} onClick={() => guide.jump(item.path)}>
        {item.done ? <CheckCircle2 className="text-success" aria-hidden="true" /> : <Circle className="text-muted-foreground" aria-hidden="true" />}
        <span className="sr-only">{t(item.done ? 'guide.complete' : 'guide.incomplete')}: </span>{item.label}
      </Button>)}
      {compact && <Button size="sm" variant="outline" onClick={() => settings.open('guide')}>{t('guide.title')}</Button>}
    </div>
  </section>;
}
