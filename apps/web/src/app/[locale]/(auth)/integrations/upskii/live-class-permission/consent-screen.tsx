import { Button } from '@tuturuuu/ui/button';
import { LoadingRegion, Skeleton, SkeletonLine } from '@tuturuuu/ui/skeleton';
import { ExpiredLinkIllustration } from '../../../login/auth-illustrations';
import { AuthStateCard } from '../../../login/auth-state-card';
import { AccountRow, AppPair } from './consent-parts';
import {
  type ConsentCopy,
  type ConsentView,
  UPSKII_RETURN_URL,
} from './consent-model';
import { PermissionCard } from './permission-card';

function BackToUpskii({ label }: { label: string }) {
  return (
    <Button asChild className="h-12 w-full font-bold">
      <a href={UPSKII_RETURN_URL.cancelled}>{label}</a>
    </Button>
  );
}

/** Renders exactly one designed view for each server-decided state. */
export function ConsentScreen({
  copy,
  locale,
  switchHref,
  view,
}: {
  copy: ConsentCopy;
  locale: string;
  switchHref: string;
  view: ConsentView;
}) {
  switch (view.kind) {
    case 'not-linked':
      return (
        <AuthStateCard
          description={copy.notLinkedDescription}
          illustration={<ExpiredLinkIllustration />}
          title={copy.notLinkedTitle}
          titleAs="h1"
        >
          {view.account ? (
            <AccountRow
              account={view.account}
              copy={copy}
              switchHref={switchHref}
            />
          ) : null}
          <BackToUpskii label={copy.back} />
        </AuthStateCard>
      );
    case 'hosting-unavailable':
      return (
        <AuthStateCard
          description={copy.hostingDescription}
          illustration={<AppPair label={copy.appPair} />}
          title={copy.hostingTitle}
          titleAs="h1"
        >
          <AccountRow
            account={view.account}
            copy={copy}
            switchHref={switchHref}
            upskiiLine={copy.upskiiAccount}
          />
          <BackToUpskii label={copy.back} />
        </AuthStateCard>
      );
    case 'needs-grant':
    case 'granted':
      return (
        <PermissionCard
          account={view.account}
          copy={copy}
          granted={view.kind === 'granted'}
          linkId={view.linkId}
          locale={locale}
          switchHref={switchHref}
        />
      );
    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}

/** Layout-matched placeholder while the session and link load. */
export function ConsentSkeleton({ label }: { label: string }) {
  return (
    <LoadingRegion
      className="flex w-full flex-col gap-4 rounded-[28px] border bg-card p-6"
      srLabel={label}
    >
      <div className="flex items-center justify-center gap-3 pt-2">
        <Skeleton className="size-14 rounded-2xl" />
        <Skeleton className="h-px w-16" />
        <Skeleton className="size-14 rounded-2xl" />
      </div>
      <div className="flex flex-col items-center gap-2">
        <SkeletonLine className="w-3/4" size="lg" />
        <SkeletonLine className="w-5/6" />
      </div>
      <Skeleton className="h-16 rounded-2xl" />
      <Skeleton className="h-40 rounded-2xl" />
      <div className="grid grid-cols-2 gap-2.5">
        <Skeleton className="h-12 rounded-full" />
        <Skeleton className="h-12 rounded-full" />
      </div>
    </LoadingRegion>
  );
}
