import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Copy } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect } from 'react';
import { standalone } from '../../standalone';
import { useI18n } from '../i18n';
import { appBuild, appChannel, infoText, systemOf } from '../lib/app-info';
import { copyText } from '../lib/clipboard';
import { metaQuery } from '../queries';
import { updateQuery } from '../settings-api';
import { LumenLogo } from './lumen-logo';
import { MovedRow } from './moved-notice';
import { NoticesDialog } from './notices-dialog';
import { showPart } from './settings-section';
import { UpdatesSection } from './settings-updates';
import { WhatsNew } from './whats-new';

/** Pages that exist, checked by hand: tuturuuu.com answers unknown addresses as if they were pages. */
const LINKS = [
  { label: 'about.website', en: 'https://tuturuuu.com/download#lumen', vi: 'https://tuturuuu.com/vi/download#lumen' },
  { label: 'guide.docs', en: 'https://github.com/tutur3u/platform/tree/main/apps/lumen/app#readme' },
  { label: 'about.licence', en: 'https://github.com/tutur3u/platform/blob/main/LICENSE' },
  { label: 'about.privacy', en: 'https://tuturuuu.com/privacy', vi: 'https://tuturuuu.com/vi/privacy' },
] as const;

/** Which Lumen this is, whether there is a newer one, and what changed. */
export function AboutView({ part }: { part?: string }) {
  const { t, language } = useI18n();
  const meta = useQuery(metaQuery);
  const checkout = useQuery({ ...updateQuery, enabled: false }).data?.current;
  const version = meta.data?.version;
  const settled = !meta.isPending;
  useEffect(() => { if (settled && (part === 'updates' || part === 'changes')) showPart(part); }, [part, settled]);
  const facts = [
    [t('settings.version'), version], [t('about.build'), appBuild(checkout)], [t('about.channel'), t(`about.channel.${appChannel()}`)],
  ] as const;
  const copy = async () => {
    if (await copyText(infoText([...facts, [t('about.system'), systemOf(navigator.userAgent)]]))) toast.success(t('hardware.copied'));
    else toast.error(t('error.clipboard'));
  };
  return (
    <>
      <section aria-labelledby="about-lumen" className="rounded-xl border bg-card p-4 md:p-5">
        <div className="flex flex-wrap items-center gap-4">
          <LumenLogo className="size-14" />
          <div className="min-w-40 flex-1">
            <h3 id="about-lumen" className="font-semibold text-xl tracking-tight">Lumen</h3>
            <p className="text-muted-foreground text-sm">{t('about.by')}</p>
          </div>
          <Button size="sm" variant="outline" disabled={!version} onClick={() => void copy()}><Copy aria-hidden="true" />{t('about.copy')}</Button>
        </div>
        <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-3 border-t pt-4 text-sm">
          {facts.map(([label, value]) => value && <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}
        </dl>
      </section>
      <MovedRow />
      <UpdatesSection />
      {version && <WhatsNew version={version} />}
      <footer>
        <nav aria-label={t('about.links')} className="-mx-2 flex flex-wrap gap-1">
          {LINKS.map((link) => (
            <Button key={link.label} asChild size="sm" variant="ghost">
              <a href={language === 'vi' && 'vi' in link ? link.vi : link.en} target="_blank" rel="noreferrer">{t(link.label)}<ArrowUpRight aria-hidden="true" /></a>
            </Button>
          ))}
          {/* A source checkout has each licence in its package's own folder. */}
          {standalone && <NoticesDialog />}
        </nav>
      </footer>
    </>
  );
}
