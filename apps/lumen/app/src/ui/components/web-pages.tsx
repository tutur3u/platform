import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Globe, ShieldCheck } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import type { WebPage, WebUsed } from '../../web/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { DateText } from './date-text';
import './web-pages.css';

const siteOf = (address: string) => new URL(address).hostname.replace(/^www\./, '');

/** The number of a web page in an answer. It opens the page, as there is no record behind it. */
export function WebPill({ number, page }: { number: number; page?: WebPage }) {
  const { t } = useI18n();
  if (!page) return <span className="lumen-cite-missing">W{number}</span>;
  const name = t('web.cited', { n: number, title: page.title, site: siteOf(page.address) });
  return (
    <a className="lumen-cite lumen-cite-web" href={page.address} title={name} aria-label={name} rel="noreferrer noopener" target="_blank">
      <Globe aria-hidden="true" /><span>W{number}</span>
    </a>
  );
}

/** The words of a search that waits for the person. */
export const heldWords = (threadId: string) => ({ queryKey: ['web-held', threadId], gcTime: 0, staleTime: 0 });

/** What an answer took from the web, under it and apart from its records. */
export function WebPages({ web, threadId, onAgain }: { web: WebUsed; threadId: string; /** Answers the question again. Only for the last one. */ onAgain?: () => void }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const path = `/api/chat/${encodeURIComponent(threadId)}/web`;
  // They can be a record's, so neither the chat nor the page keeps them.
  const held = useQuery({ ...heldWords(threadId), queryFn: () => api<{ words: string }>(path), enabled: Boolean(web.held && onAgain) });
  const words = held.data?.words;
  const allow = useMutation({
    // Exactly the words that stand here. When others wait by now, Lumen says so and allows none.
    mutationFn: () => api(path, { method: 'PUT', body: { allow: true, words } }),
    onSuccess: () => onAgain?.(),
    onError: (failure) => {
      toast.error(errorMessage(failure));
      void client.invalidateQueries({ queryKey: heldWords(threadId).queryKey });
    },
  });
  if (!web.pages.length && !web.held) return null;
  return (
    <section className="web-pages" aria-label={t('web.pages')}>
      {web.pages.length > 0 && <>
        <h4><Globe aria-hidden="true" />{t('web.pages')}</h4>
        <ol>
          {web.pages.map((page) => (
            <li key={page.number}>
              <span className="web-pages-number">W{page.number}</span>
              <a href={page.address} title={page.address} rel="noreferrer noopener" target="_blank">
                <span>{page.title}</span><ExternalLink aria-hidden="true" />
              </a>
              <span className="web-pages-from">{siteOf(page.address)} · {t(page.read ? 'web.readAt' : 'web.foundAt')} <DateText value={page.at} clock="minutes" /></span>
            </li>
          ))}
        </ol>
      </>}
      {web.held && (
        <div className="web-pages-held">
          <ShieldCheck aria-hidden="true" />
          <div>
            <p>{t(!onAgain ? 'web.heldBefore' : allow.isSuccess ? 'web.allowed' : words ? 'web.held' : words === '' ? 'web.heldGone' : 'web.heldBefore')}</p>
            {onAgain && words && !allow.isSuccess && <>
              <p className="web-pages-words">{words}</p>
              <p>{t('web.heldAsk')}</p>
            </>}
          </div>
          {onAgain && words && !allow.isSuccess && <Button type="button" size="sm" variant="outline" disabled={allow.isPending} onClick={() => allow.mutate()}>{t('web.allow')}</Button>}
        </div>
      )}
    </section>
  );
}
