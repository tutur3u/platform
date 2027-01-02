import { Gift, RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import { type Build, buildsHere } from '../../../../../src/shared/news/entries';
import type { AppFacts } from '../../../../../src/shared/settings';
import {
  type Channel,
  type ChannelNews,
  isOpenable,
  type UpdateNews,
  type UpdateSettings,
  type UpdateWhen,
} from '../../../../../src/shared/updates';
import {
  ENROLLMENTS,
  stateKey,
  UPDATE_FAULTS,
  UPDATE_WHENS,
} from '../../../../../src/shared/updates-text';
import {
  type Stay,
  stayedText,
} from '../../../../../src/shared/update-stays';
import { shownVersion } from '../../../../../src/shared/version';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { type Language, useI18n } from '../../i18n';
import { dateLocale } from '../../lib/dates';
import type { OwnAnswer } from '../../this-mac';
import { SettingsColumn } from './column';
import { CHANNELS, versionInfo } from './fact-lines';
import {
  acceptUpdate,
  checkForUpdate,
  exportCopy,
  installUpdate,
  openChannel,
  retryUpdate,
  updateBySelf,
  updateWhen,
  useAppFacts,
} from './mac-api';
import { withAdded } from './news-added';

type Ask = (does: () => Promise<OwnAnswer>) => void;
type Part = { isAsking: boolean; ask: Ask };

const timeIn = (language: Language, at: number) =>
  new Intl.DateTimeFormat(dateLocale(language), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(at);

/** The share that is here, or without one the size that is known. */
function loaded(
  { progress, size }: UpdateNews,
  t: ReturnType<typeof useI18n>['t'],
  language: Language
) {
  if (progress?.total)
    return `${Math.floor((progress.done / progress.total) * 100)}%`;
  const bytes = progress?.done ?? size;
  if (bytes === undefined || bytes === null) return null;
  const megabytes = new Intl.NumberFormat(language, {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: 1,
  }).format(bytes / 1_000_000);
  return t(progress ? 'appUpdates.soFar' : 'appUpdates.loadingSize', {
    size: megabytes,
  });
}

/** The one thing that helps now. */
function Act({
  news: { is, available, canRetry },
  canAccept,
  isAsking,
  ask,
}: Part & { news: UpdateNews; canAccept: boolean }) {
  const { t } = useI18n();
  const button = (label: string, does: () => Promise<OwnAnswer>) => (
    <Button
      type="button"
      size="sm"
      disabled={isAsking}
      onClick={() => ask(does)}
    >
      {label}
    </Button>
  );
  if (is === 'ready') return button(t('appUpdates.install'), installUpdate);
  if (is === 'available' && available && canAccept)
    return button(t('appUpdates.accept'), () => acceptUpdate(available));
  if (canRetry) return button(t('appUpdates.retry'), retryUpdate);
  const isBusy = ['checking', 'loading', 'preparing', 'installing'];
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={isAsking || isBusy.includes(is)}
      onClick={() => ask(checkForUpdate)}
    >
      <RefreshCw aria-hidden="true" />
      {t('appUpdates.check')}
    </Button>
  );
}

function State({
  news,
  canAccept,
  stayed,
  ...part
}: Part & { news: UpdateNews; canAccept: boolean; stayed: Stay | null }) {
  const { t, language } = useI18n();
  const { is, current, available, checkedAt, offerEndedAt, why } = news;
  return (
    <SettingsRow
      label={<span role="status">{t(stateKey(news))}</span>}
      hint={
        <>
          {why && <div>{t(UPDATE_FAULTS[why])}</div>}
          {is === 'loading' && <div>{loaded(news, t, language)}</div>}
          {news.putOff && <div>{t('appUpdates.putOff')}</div>}
          {stayed && (
            <div role="alert">{stayedText(stayed, language === 'vi')}</div>
          )}
          {is === 'unoffered' && offerEndedAt && (
            <div>
              {t('appUpdates.offerEnded', {
                when: timeIn(language, offerEndedAt),
              })}
            </div>
          )}
          {current && (
            <div>{t('appUpdates.current', {
                version: shownVersion({ version: current }),
              })}</div>
          )}
          {available && (
            <div>{t('appUpdates.next', {
                version: shownVersion({ version: available }),
              })}</div>
          )}
          <div>
            {checkedAt === null
              ? t('appUpdates.neverChecked')
              : t('appUpdates.checkedAt', {
                  when: timeIn(language, checkedAt),
                })}
          </div>
        </>
      }
    >
      <Act news={news} canAccept={canAccept} {...part} />
    </SettingsRow>
  );
}

function Choices({ news, isAsking, ask }: Part & { news: UpdateNews }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <>
      <SettingsRow
        label={<label htmlFor={`${id}-auto`}>{t('appUpdates.auto')}</label>}
      >
        <Switch
          id={`${id}-auto`}
          checked={news.auto}
          disabled={isAsking}
          onCheckedChange={(on) => ask(() => updateBySelf(on))}
        />
      </SettingsRow>
      {news.auto && (
        <SettingsRow
          label={<span id={`${id}-when`}>{t('appUpdates.when')}</span>}
        >
          <Select
            value={news.when ?? ''}
            disabled={isAsking}
            onValueChange={(when) => ask(() => updateWhen(when as UpdateWhen))}
          >
            <SelectTrigger aria-labelledby={`${id}-when`} className="min-w-56">
              <SelectValue placeholder={t('appUpdates.choose')} />
            </SelectTrigger>
            <SelectContent>
              {news.modes.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {t(UPDATE_WHENS[mode])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      )}
      {news.enrollment && (
        <SettingsRow label={t('appUpdates.enrollment')}>
          <span className="text-muted-foreground text-sm">
            {t(ENROLLMENTS[news.enrollment])}
          </span>
        </SettingsRow>
      )}
    </>
  );
}

function Channels({
  channels,
  isAsking,
  ask,
}: Part & { channels: ChannelNews }) {
  const { t } = useI18n();
  const id = useId();
  const { current, choices, canOpen, opening } = channels;
  return (
    <SettingsRow
      label={<span id={id}>{t('appUpdates.channel')}</span>}
      hint={t(canOpen ? 'appUpdates.channelHint' : 'appUpdates.noChannel')}
    >
      {/* It shows the app that runs, also while another one is being loaded. */}
      <Select
        value={current}
        disabled={isAsking || opening !== null}
        onValueChange={(to) => ask(() => openChannel(to as Channel))}
      >
        <SelectTrigger aria-labelledby={id} className="min-w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((one) => (
            <SelectItem
              key={one}
              value={one}
              disabled={!isOpenable(channels, one)}
            >
              {isOpenable(channels, one)
                ? t(CHANNELS[one])
                : t('appUpdates.notThere', { name: t(CHANNELS[one]) })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}

/** It needs no update and no other version, so nothing of those holds it back. */
function Backup({ isAsking, ask }: Part) {
  const { t } = useI18n();
  return (
    <SettingsRow
      label={t('appUpdates.backup')}
      hint={t('appUpdates.backupHint')}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isAsking}
        onClick={() => ask(exportCopy)}
      >
        {t('appUpdates.export')}
      </Button>
    </SettingsRow>
  );
}

/** Which build runs here. What the app doesn't know is left out. */
export function Installed({ facts }: { facts: AppFacts }) {
  const { t, language } = useI18n();
  const { builtAt } = versionInfo(facts, t, language);
  const details = [
    facts.build !== null && t('updates.build', { number: facts.build }),
    builtAt !== null && t('updates.made', { when: timeIn(language, builtAt) }),
  ].filter((one) => one !== false);
  return (
    <SettingsSection id="updates-installed" title={t('updates.installed')}>
      <SettingsRow
        label={[facts.name, facts.shown ?? facts.version].filter(Boolean).join(' ')}
        hint={details.length > 0 ? details.join(' · ') : undefined}
      >
        {null}
      </SettingsRow>
    </SettingsSection>
  );
}

/** One press after the other, and a word if it did not work. */
function useAsk(): Part {
  const { t } = useI18n();
  const [isAsking, setAsking] = useState(false);
  const ask: Ask = async (does) => {
    if (isAsking) return;
    setAsking(true);
    try {
      const answer = await does();
      // `unknown`: the app was locked meanwhile, so it may be done.
      // Why a restart did not go ahead stands beside its button.
      if (!answer.ok && answer.why !== 'unknown' && does !== installUpdate)
        toast.error(t('appUpdates.notSaved'));
    } finally {
      setAsking(false);
    }
  };
  return { isAsking, ask };
}

/** How this app updates, and the way to our other versions. The menu shows the same. */
export function Updates({
  updates: { update, canAccept = false, stayed = null, channels },
  name = 'Tuturuuu',
}: {
  updates: UpdateSettings;
  /** The name of the app that runs. */
  name?: string;
}) {
  const { t } = useI18n();
  const part = useAsk();
  const copy = useAsk();
  return (
    <SettingsSection id="updates" title={t('updates.next')}>
      {update ? (
        <>
          <State
            news={update}
            canAccept={canAccept}
            stayed={stayed}
            {...part}
          />
          <Choices news={update} {...part} />
        </>
      ) : channels.current === 'dev' ? (
        <SettingsRow
          label={t('appAbout.updatesByUs')}
          hint={t('appAbout.updatesByUsHint', { app: name })}
        >
          {null}
        </SettingsRow>
      ) : (
        <SettingsRow label={t('appAbout.updatesByHand')}>{null}</SettingsRow>
      )}
      <Channels channels={channels} {...part} />
      <Backup {...copy} />
    </SettingsSection>
  );
}

/** The page "What's new" has the changes, so this only leads there. The newest entry of the news can be another build, so it is compared. */
export function NewHere({
  build,
  running,
}: {
  build: Build | undefined;
  /** The number of the build that runs here. */
  running: number | null;
}) {
  const { t } = useI18n();
  if (!build || running === null || build.number !== running) return null;
  if (build.changes.length === 0) return null;
  return (
    <SettingsSection id="updates-new" title={t('appAbout.news')}>
      <SettingsRow label={t('updates.all', { number: build.changes.length })}>
        <Button asChild variant="outline" size="sm">
          <a href="#/settings/whats-new">
            <Gift aria-hidden="true" />
            {t('updates.whatsNew')}
          </a>
        </Button>
      </SettingsRow>
    </SettingsSection>
  );
}

/** Settings, Updates: the build that runs, the next one, and what is new. */
export default function UpdatesPage() {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  if (!facts || Array.isArray(facts))
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {t('appAbout.unknown')}
      </p>
    );
  const [build] = withAdded(buildsHere());
  return (
    <SettingsColumn>
      <Installed facts={facts} />
      <Updates updates={facts.updates} name={facts.name} />
      <NewHere build={build} running={facts.build} />
    </SettingsColumn>
  );
}
