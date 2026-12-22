import { UserIcon } from '@tuturuuu/icons';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { resolveUserDisplayName } from '@tuturuuu/utils/name-helper';
import { useLocale, useTranslations } from 'next-intl';
import type { ExtendedTimeTrackingRequest } from '../page';
import { formatRequestDateTime } from './request-dates';

interface UserInfoCardProps {
  request: ExtendedTimeTrackingRequest;
}

export function UserInfoCard({ request }: UserInfoCardProps) {
  const t = useTranslations('time-tracker.requests');
  const locale = useLocale();

  return (
    <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-4">
      {request.user ? (
        <>
          <Avatar className="h-12 w-12 shrink-0">
            <AvatarImage src={request.user.avatar_url || ''} />
            <AvatarFallback className="bg-linear-to-br from-dynamic-blue to-dynamic-purple font-semibold text-white">
              {request.user.display_name?.[0] ||
                request.user.user_private_details.email?.[0] ||
                'U'}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium text-foreground">
              {resolveUserDisplayName(
                {
                  ...request.user,
                  email: request.user.user_private_details?.email,
                },
                { fallback: t('detail.unknownUser') }
              )}
            </p>
            <p className="text-muted-foreground text-sm">
              {request.user.user_private_details.email}
            </p>
            <p className="text-muted-foreground text-xs">
              {formatRequestDateTime(request.created_at, locale)}
            </p>
          </div>
        </>
      ) : (
        <>
          <Avatar className="h-12 w-12 shrink-0">
            <AvatarFallback className="bg-linear-to-br from-dynamic-blue to-dynamic-purple font-semibold text-white">
              <UserIcon className="h-6 w-6" />
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium text-foreground">
              {t('detail.unknownUser')}
            </p>
            <p className="text-muted-foreground text-xs">
              {formatRequestDateTime(request.created_at, locale)}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
