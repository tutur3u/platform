import { RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { type ReactNode, useId, useState } from 'react';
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
import { CHANNELS } from './fact-lines';
import {
  acceptUpdate,
  checkForUpdate,
  exportCopy,
  installUpdate,
  openChannel,
  retryUpdate,
  updateBySelf,
  updateWhen,
} from './mac-api';

type Ask = (does: () => Promise<OwnAnswer>) => void;
type Part = { isAsking: boolean; ask: Ask };

const timeIn = (language: Language, at: number) =>
  new Intl.DateTimeFormat(dateLocale(language), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(at);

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
  ...part
}: Part & { news: UpdateNews; canAccept: boolean }) {
  const { t, language } = useI18n();
  const { is, current, available, checkedAt, offerEndedAt, why } = news;
  return (
    <SettingsRow
      label={<span role="status">{t(stateKey(news))}</span>}
      hint={
        <>
          {why && <div>{t(UPDATE_FAULTS[why])}</div>}
          {is === 'unoffered' && offerEndedAt && (
            <div>
              {t('appUpdates.offerEnded', {
                when: timeIn(language, offerEndedAt),
              })}
            </div>
          )}
          {current && (
            <div>{t('appUpdates.current', { version: current })}</div>
          )}
          {available && (
            <div>{t('appUpdates.next', { version: available })}</div>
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
      hint={canOpen ? undefined : t('appUpdates.noChannel')}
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
      {/* It shows the app that runs, also while another one is being loaded. */}
      <Select
        value={current}
        disabled={isAsking || opening !== null}
        onValueChange={(to) => ask(() => openChannel(to as Channel))}
      >
        <SelectTrigger aria-labelledby={id} className="min-w-36">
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

/** How this app updates, and the way to our other versions. The menu shows the same. */
export function Updates({
  updates: { update, canAccept = false, channels },
  children,
}: {
  updates: UpdateSettings;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [isAsking, setAsking] = useState(false);
  const ask: Ask = async (does) => {
    if (isAsking) return;
    setAsking(true);
    try {
      const answer = await does();
      // `unknown`: the app was locked meanwhile, so it may be done.
      if (!answer.ok && answer.why !== 'unknown')
        toast.error(t('appUpdates.notSaved'));
    } finally {
      setAsking(false);
    }
  };
  const part = { isAsking, ask };
  return (
    <SettingsSection id="updates" title={t('place.updates')}>
      {update ? (
        <>
          <State news={update} canAccept={canAccept} {...part} />
          <Choices news={update} {...part} />
        </>
      ) : (
        <SettingsRow label={t('appAbout.updatesByHand')}>{null}</SettingsRow>
      )}
      <Channels channels={channels} {...part} />
      {children}
    </SettingsSection>
  );
}
