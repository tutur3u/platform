import { ArrowUpRight, LogIn } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import type { OfferedPlan } from '../../../../../src/shared/account-plan';
import { DateText } from '../../components/date-text';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { leaveFor, useAppFacts } from './mac-api';
import { NotLoaded } from './not-loaded';
import { useCredits, usePlan } from './profile-query';

function usePrice() {
  const { t, language } = useI18n();
  return ({ prices, isPerSeat }: OfferedPlan) =>
    prices
      .map(({ cycle, cents }) =>
        t(
          cycle === 'year'
            ? isPerSeat
              ? 'planSettings.seatYear'
              : 'planSettings.year'
            : isPerSeat
              ? 'planSettings.seatMonth'
              : 'planSettings.month',
          {
            price: new Intl.NumberFormat(language, {
              style: 'currency',
              currency: 'USD',
              maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
            }).format(cents / 100),
          }
        )
      )
      .join(' · ') || t('planSettings.free');
}

function CurrentPlan() {
  const { t } = useI18n();
  const plan = usePlan();
  const current = plan.isSuccess ? plan.data.current : null;
  return (
    <SettingsSection
      title={t('profileSettings.plan')}
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void leaveFor({ to: 'account', page: 'plan' })}
        >
          {t('profileSettings.change')}
          <ArrowUpRight aria-hidden="true" />
        </Button>
      }
    >
      <SettingsRow label={t('planSettings.plan')}>
        {plan.isSuccess ? (current?.name ?? t('planSettings.free')) : '—'}
      </SettingsRow>
      {current?.cycle && (
        <SettingsRow label={t('planSettings.paid')}>
          {t(
            current.cycle === 'year'
              ? 'planSettings.yearly'
              : 'planSettings.monthly'
          )}
        </SettingsRow>
      )}
      {current?.seats != null && (
        <SettingsRow label={t('planSettings.seats')}>
          {current.seats}
        </SettingsRow>
      )}
      {current?.until && (
        <SettingsRow
          label={t(
            current.isEnding ? 'planSettings.ends' : 'planSettings.renews'
          )}
        >
          <DateText value={current.until} />
        </SettingsRow>
      )}
    </SettingsSection>
  );
}

function CreditsLeft() {
  const { t, language } = useI18n();
  const credits = useCredits();
  const value = credits.isSuccess ? credits.data : null;
  const number = (one: number) =>
    new Intl.NumberFormat(language, { maximumFractionDigits: 0 }).format(one);
  const share = value?.total
    ? Math.min(100, (value.left / value.total) * 100)
    : 0;
  return (
    <SettingsSection title={t('planSettings.credits')}>
      <SettingsRow label={t('planSettings.left')} wide>
        <div className="space-y-2">
          <Progress value={share} aria-label={t('planSettings.left')} />
          <p className="text-muted-foreground text-sm tabular-nums">
            {value
              ? t('planSettings.leftOf', {
                  left: number(value.left),
                  total: number(value.total),
                })
              : '—'}
          </p>
        </div>
      </SettingsRow>
      {value?.until && (
        <SettingsRow label={t('planSettings.fresh')}>
          <DateText value={value.until} />
        </SettingsRow>
      )}
    </SettingsSection>
  );
}

function Offered() {
  const { t } = useI18n();
  const priceOf = usePrice();
  const plan = usePlan();
  if (!plan.isSuccess || plan.data.offered.length === 0) return null;
  return (
    <SettingsSection title={t('planSettings.offered')}>
      {plan.data.offered.map((one) => (
        <SettingsRow
          key={one.name}
          label={one.name}
          hint={one.isCurrent && t('planSettings.current')}
        >
          <span className="text-sm tabular-nums">{priceOf(one)}</span>
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}

function Whole() {
  const { t } = useI18n();
  const both = [usePlan(), useCredits()];
  return (
    <>
      <CurrentPlan />
      <CreditsLeft />
      <Offered />
      <NotLoaded
        isAsking={both.some((one) => one.isFetching)}
        again={() => {
          for (const one of both) if (one.isError) void one.refetch();
        }}
      >
        {both.some((one) => one.isError) && t('frame.failed')}
      </NotLoaded>
    </>
  );
}

/** The plan of the account, what is left of it, and the others there are. */
export default function PlanAndBilling() {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  if (facts?.signedIn !== false)
    return (
      <SettingsColumn>
        <Whole />
      </SettingsColumn>
    );
  return (
    <SettingsColumn>
      <SettingsSection title={t('profileSettings.plan')}>
        <SettingsRow label={t('profileSettings.signedOut')}>
          <Button
            size="sm"
            type="button"
            onClick={() => void leaveFor({ to: 'sign-in' })}
          >
            <LogIn aria-hidden="true" />
            {t('notices.signInNow')}
          </Button>
        </SettingsRow>
      </SettingsSection>
    </SettingsColumn>
  );
}
