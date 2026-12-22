import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, BookOpen, CheckCircle2, Circle, Play, Search } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import { ARTICLES } from '../../guide/articles';
import { setupQuery } from '../guide-api';
import { useI18n } from '../i18n';
import { metaQuery } from '../queries';
import { AboutLumen } from './about-lumen';
import { LumenLogo } from './lumen-logo';
import { DocumentationLink } from './documentation-link';
import { useGuide } from './guide-provider';
import { Markdown } from './markdown';
import { ShortcutsSection } from './settings-updates';

export function GuideView() {
  const { t, language } = useI18n();
  const guide = useGuide();
  const setup = useQuery(setupQuery).data;
  const [q, setQuery] = useState('');
  const [selected, select] = useState('getting-started');
  const [shortcuts, setShortcuts] = useState(false);
  const needle = q.trim().toLocaleLowerCase(language);
  const articles = ARTICLES.filter((article) => `${article.title[language]} ${article.body[language]}`.toLocaleLowerCase(language).includes(needle));
  const article = articles.find(item => item.id === selected) ?? articles[0];
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
      <header className="space-y-4 rounded-2xl border bg-gradient-to-br from-primary/10 to-card p-5">
        <h1 className="flex items-center gap-3 font-semibold text-2xl tracking-tight"><LumenLogo />Lumen · {t('guide.title')}</h1>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => guide.tour()}><Play aria-hidden="true" />{t('guide.tour')}</Button>
          <Button asChild size="sm" variant="outline">
            <Link to="/changelog">{t('changes.title')}</Link>
          </Button>
          <DocumentationLink />
          <Button size="sm" variant="outline" onClick={() => setShortcuts(true)}>{t('guide.shortcuts')}</Button>
          <Button size="sm" variant="outline" onClick={guide.setup}>{t('guide.setup')}</Button>
          {setup?.scenario && setup.collection && <Button size="sm" variant="outline"
            onClick={() => guide.scenarioTour(setup.scenario!, setup.collection!)}>{t('guide.scenarioTour')}</Button>}
        </div>
        <GettingStartedChecklist />
      </header>
      <div className="grid items-start gap-4 md:grid-cols-[minmax(13rem,32%)_minmax(0,1fr)]">
        <nav aria-label={t('guide.title')} className="space-y-3">
          <div className="flex items-center gap-2">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Input value={q} onChange={(event) => setQuery(event.target.value)} aria-label={t('guide.search')} placeholder={t('guide.search')} />
          </div>
          <div className="max-h-44 space-y-1 overflow-y-auto md:max-h-none">
            {articles.map(item => (
              <button key={item.id} type="button" aria-current={article?.id === item.id ? 'page' : undefined}
                onClick={() => select(item.id)}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-muted aria-[current=page]:bg-primary/10 aria-[current=page]:font-semibold">
                <BookOpen className="size-4 shrink-0" aria-hidden="true" />{item.title[language]}
              </button>
            ))}
          </div>
        </nav>
        {article ? <article className="min-w-0 space-y-5 rounded-2xl border bg-card p-5 md:p-7">
          <h2 aria-live="polite" className="font-semibold text-xl">{article.title[language]}</h2>
          <Markdown key={article.id} text={article.body[language]} />
          <div className="flex flex-wrap gap-2 border-t pt-4">
            {article.id !== 'credits' && <Button variant="outline" size="sm" onClick={() => guide.jump(article.target)}><ArrowUpRight aria-hidden="true" />{t('guide.openFeature')}</Button>}
            <DocumentationLink page={article.id} />
          </div>
        </article> : <div className="rounded-xl border border-dashed p-6 text-center">
          <p role="status" className="mb-3 text-muted-foreground">{t('guide.empty')}</p>
          <Button variant="outline" onClick={() => setQuery('')}>{language === 'vi' ? 'Xóa tìm kiếm' : 'Clear search'}</Button>
        </div>}
      </div>
      <footer><AboutLumen /></footer>
      <Dialog open={shortcuts} onOpenChange={setShortcuts}>
        <DialogContent className="max-h-[90dvh] overflow-auto" aria-describedby={undefined}>
          <DialogTitle>{t('guide.shortcuts')}</DialogTitle>
          <ShortcutsSection />
          <p className="text-muted-foreground text-sm">{t('guide.chatShortcut')}</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function GettingStartedChecklist({ compact }: { compact?: boolean }) {
  const { t } = useI18n();
  const guide = useGuide();
  const status = useQuery(setupQuery).data;
  const ready = useQuery(metaQuery).data?.providers.some((item) => item.canAnswer && item.ready);
  if (!status) return null;
  const steps = [
    { label: t('guide.addStep'), done: status.data, path: 'import' },
    { label: t('guide.modelStep'), done: status.model || ready, path: 'embeddings' },
    { label: t('guide.chatStep'), done: status.chat, path: 'chat' },
  ];
  if (steps.every((item) => item.done)) return null;
  return <section className={`rounded-lg border bg-card p-3 ${compact ? 'mx-4 md:mx-6 mb-3' : ''}`}>
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-auto font-semibold text-sm">{t('guide.checklist')}</h2>
      {steps.map((item) => <Button variant="ghost" size="sm" key={item.path} onClick={() => guide.jump(item.path)}>
        {item.done ? <CheckCircle2 className="text-success" aria-hidden="true" /> : <Circle className="text-muted-foreground" aria-hidden="true" />}
        <span className="sr-only">{t(item.done ? 'guide.complete' : 'guide.incomplete')}: </span>{item.label}
      </Button>)}
      {compact && <Button asChild size="sm" variant="outline"><Link to="/guide">{t('guide.title')}</Link></Button>}
    </div>
  </section>;
}
