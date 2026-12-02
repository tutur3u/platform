import { Button } from '@tuturuuu/ui/button';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { useTranslations } from 'next-intl';
import AccountBadge from './account-badge';

/**
 * Names the identity the viewer acts as, with the account switcher beside it.
 * The name has its own line so long labels never squeeze it out on phones.
 */
export default function LoggedInAsButton() {
  const t = useTranslations();
  const {
    user: guestUser,
    originalPlatformUser,
    setDisplayMode,
  } = useTimeBlocking();

  const user = guestUser ?? originalPlatformUser;
  const name =
    user?.display_name ||
    originalPlatformUser?.email ||
    t('meet-together-plan-details.anonymous');

  return (
    <div className="flex w-full min-w-0 items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2 text-sm lg:w-auto lg:justify-end lg:border-0 lg:bg-transparent lg:p-0">
      <div className="min-w-0 lg:text-right">
        <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs lg:justify-end">
          {user?.id
            ? t('meet-together-plan-details.interacting_as')
            : t('meet-together-plan-details.viewing_as')}
          {user?.id ? (
            <AccountBadge
              type={
                user.is_guest !== true && originalPlatformUser?.id
                  ? 'PLATFORM'
                  : 'GUEST'
              }
            />
          ) : null}
        </p>
        <p className="truncate font-medium">{name}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        onClick={() => setDisplayMode('account-switcher')}
      >
        {user?.id
          ? t('meet-together-plan-details.switch_account')
          : t('common.login')}
      </Button>
    </div>
  );
}
