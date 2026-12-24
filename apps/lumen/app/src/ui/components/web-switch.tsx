import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import type { ChatScope } from '../../chat/types';
import type { WebStatus } from '../../web/service';
import { CREDITS, ON_THE_WEB } from '../../web/types';
import { chatQuery } from '../chat-api';
import { useI18n } from '../i18n';
import { useCatalogModels } from '../model-choice-api';
import { useSaveSettings } from '../settings-api';
import { useSettingsNavigation } from '../settings-navigation';
import type { ProviderInfo } from '../types';
import { useClosed, useWebStatus, webChanged } from '../web-state';
import { FirecrawlTerms } from './firecrawl-terms';
import type { PlanTarget } from './plan-actions';
import './chat-change-card.css';
import './web-switch.css';

/** A press this soon after the card came was meant for what stood there before. */
const SETTLE_MS = 500;
/** What a yes depends on. */
const TERMS = ['on', 'here', 'key', 'daily'] as const satisfies readonly (keyof WebStatus)[];

/** Whether this project may use the web, and the only way to change that outside of Settings: the same setting. */
function useWeb() {
  const { errorMessage } = useI18n();
  const client = useQueryClient();
  const { data, isError, isFetching, refetch } = useWebStatus();
  const save = useSaveSettings();
  /** Nothing while Lumen has not said it, or could not the last time: then nobody can tell what is on or what it costs. */
  const status = isError ? undefined : data;
  const [checking, setChecking] = useState(false);
  const set = (on: boolean, then?: () => void) => save.mutate({ 'web.enabled': on }, {
    onSuccess: () => { void webChanged(client, on); then?.(); },
    onError: (failure) => { toast.error(errorMessage(failure)); },
  });
  return {
    status,
    on: status?.on === true,
    /** The whole project stays on this Mac. */
    here: status?.here === true,
    /** Not on this system, so nothing offers it. */
    elsewhere: status?.elsewhere === true,
    failed: isError,
    reading: isFetching,
    read: refetch,
    saving: save.isPending || checking,
    turnOff: () => set(false),
    /** The yes is for what the person read. With a key that was saved since, it would cost something: then the new words are shown and nothing is turned on. */
    turnOn: async (then?: () => void) => {
      setChecking(true);
      const now = await refetch();
      if (status && !now.isError && now.data && TERMS.every((part) => now.data[part] === status[part])) set(true, then);
      setChecking(false);
    },
  };
}

/** Whether this model can use the web, by the same list that Lumen goes by. While that list is not there, the provider decides. */
function useSearches(provider = '', model = '') {
  const could = ON_THE_WEB.includes(provider);
  const models = useCatalogModels(could);
  return could && (!models || models.some((item) => item.provider === provider && item.model === model && item.capabilities.includes('tool-use')));
}

/** Said before every yes: who gets the words, what stays here and what it costs. The whole text of Settings is one press away. */
function WebTerms({ status }: { status: WebStatus }) {
  const { t, language } = useI18n();
  const number = new Intl.NumberFormat(language);
  return (
    <div className="web-terms">
      <FirecrawlTerms />
      <p data-web-studio>{t('web.studio')}</p>
      <ul>
        <li>{t('webSwitch.words')}</li>
        <li>{t('web.set.leavesNever')}</li>
        <li>{t('webSwitch.found')}</li>
        <li>{status.key ? t('webSwitch.paid', { search: CREDITS.search, page: CREDITS.page, daily: number.format(status.daily) }) : t('webSwitch.free')}</li>
        <li>{t('webSwitch.stays')}</li>
      </ul>
      <details>
        <summary>{t('webSwitch.exactly')}</summary>
        <ul>
          <li>{t('web.set.leavesWords')}</li>
          <li>{t('web.set.leavesWho')}</li>
        </ul>
      </details>
    </div>
  );
}

/** Beside the model in the message box. Turning it on says first what that means, turning it off is one press. A new chat without a scope is about everything. */
export function WebSwitch({ provider, model, scope, disabled }: { provider?: ProviderInfo; model: string; scope?: ChatScope; disabled: boolean }) {
  const { t } = useI18n();
  const web = useWeb();
  const searches = useSearches(provider?.id, model);
  const [asking, setAsking] = useState(false);
  // It rests while an answer is written. So it is read again when a question goes and when its answer is there.
  const rested = useRef(disabled);
  const { read } = web;
  useEffect(() => {
    if (rested.current === disabled) return;
    rested.current = disabled;
    void read();
  }, [disabled, read]);
  if (!provider || web.elsewhere) return null;
  const never = scope && scope.kind !== 'all' ? t('webSwitch.limited') : provider.local || !searches ? t('webSwitch.model') : web.here ? t('web.set.here') : '';
  const on = web.on && !never;
  const hint = never || t(!web.status ? 'webSwitch.unknown' : on ? 'webSwitch.on' : 'webSwitch.off');
  return (
    <>
      <Button type="button" size="sm" variant={on ? 'secondary' : 'ghost'} className="chat-web" data-on={on || undefined} aria-pressed={web.status || never ? on : undefined} aria-label={`${t('webSwitch.name')} · ${hint}`} title={hint}
        disabled={disabled || Boolean(never) || !web.status || web.saving} onClick={() => { if (on) web.turnOff(); else setAsking(true); }}>
        <Globe aria-hidden="true" /><span>{t('webSwitch.name')}</span>
      </Button>
      <AlertDialog open={asking && !never && !on} onOpenChange={setAsking}>
        {/* Longer than a small window, so it scrolls. It starts at its first words, not at the button that would get the focus. */}
        <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto outline-none" onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('webSwitch.ask')}</AlertDialogTitle>
            <AlertDialogDescription asChild><div>{web.status ? <WebTerms status={web.status} /> : t('webSwitch.unknown')}</div></AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            <AlertDialogAction disabled={!web.status || web.saving} onClick={(event) => { event.preventDefault(); void web.turnOn(() => setAsking(false)); }}>{t('webSwitch.turnOn')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Above the message box, while its model is one that this project cannot ask any more. */
export function WebKept({ provider }: { provider?: string }) {
  const { t } = useI18n();
  const kept = useClosed()(provider);
  return kept ? <p className="px-1 pb-1 text-muted-foreground text-xs" role="status" data-web-kept>{t('webSwitch.kept')}</p> : null;
}

/** Under an answer that needs the web while it is off. Every word on it is Lumen's own. The press turns it on and asks the same question again. */
export function WebOfferCard({ threadId, target, disabled, onAgain }: { threadId: string; /** Who answers next. Unknown while an answer is written. */ target?: Pick<PlanTarget, 'provider' | 'model'>; disabled: boolean; onAgain: () => void }) {
  const { t } = useI18n();
  const web = useWeb();
  const settings = useSettingsNavigation();
  const [answers, setAnswers] = useState(target);
  if (target && (target.provider !== answers?.provider || target.model !== answers.model)) setAnswers(target);
  const searches = useSearches(answers?.provider, answers?.model);
  // The chat can have been limited since, and then nothing in it uses the web.
  const chat = useQuery({ ...chatQuery(threadId), enabled: false }).data;
  const never = web.here || web.elsewhere || (chat && chat.thread.scope.kind !== 'all');
  const shown = never ? undefined : answers && !searches ? 'model' : web.failed ? 'unknown' : web.status && (web.on ? 'on' : 'off');
  // A press is for what stood there. That can change under it, as when another window turns the web on.
  const came = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => { came.current = performance.now(); }, [shown, web.status?.key, web.status?.daily]);
  if (!shown) return null;
  const press = (run: () => void) => () => { if (performance.now() - came.current >= SETTLE_MS) run(); };
  if (shown === 'model' || shown === 'unknown') return (
    <section className="change-area" aria-label={t('webSwitch.name')} data-web-offer={shown}>
      <div className="change-card">
        <div className="change-row"><Globe aria-hidden="true" /><p className="change-text">{t(shown === 'model' ? 'webSwitch.model' : 'webSwitch.unknown')}</p></div>
        {shown === 'unknown' && <div className="change-buttons"><Button type="button" size="sm" variant="outline" disabled={web.reading} onClick={() => void web.read()}>{t('conversation.retry')}</Button></div>}
      </div>
    </section>
  );
  if (!web.status) return null;
  if (shown === 'on') return (
    <section className="change-area" aria-label={t('webSwitch.isOn')} data-web-offer="on">
      <div className="change-card">
        <div className="change-row"><Globe aria-hidden="true" /><p className="change-text">{t('webSwitch.isOn')}</p></div>
        <div className="change-buttons"><Button type="button" size="sm" variant="outline" disabled={disabled || !target} onClick={press(onAgain)}>{t('webSwitch.again')}</Button></div>
      </div>
    </section>
  );
  return (
    <section className="change-area" aria-label={t('webSwitch.ask')} data-web-offer="off">
      <div className="change-card web-offer">
        <div className="change-row"><Globe aria-hidden="true" /><p className="change-text font-medium">{t('webSwitch.ask')}</p></div>
        <WebTerms status={web.status} />
        <div className="change-buttons">
          <Button type="button" size="sm" variant="ghost" onClick={() => settings.open('web')}>{t('webSwitch.settings')}</Button>
          <Button type="button" size="sm" disabled={disabled || !target || web.saving} onClick={press(() => void web.turnOn(onAgain))}>{t('webSwitch.turnOnAsk')}</Button>
        </div>
      </div>
    </section>
  );
}
