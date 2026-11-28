import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import { wikiSourcePathSchema } from '@tuturuuu/wiki-core/source';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import {
  edufestPrepHref,
  loadEdufestPrepView,
} from '@/lib/workshops/edufest-prep';
import { PrepGate } from './prep-gate';
import { PrepReader } from './prep-reader';

interface Props {
  params: Promise<{ locale: string; path?: string[] }>;
}

export async function PrepRuntime({ params }: Props) {
  await connection();
  const { locale, path: segments = [] } = await params;
  const joined = decodePrepPath(segments);
  // Unknown shapes resolve as "not found" after the access check, never before.
  const path =
    joined === '' || wikiSourcePathSchema.safeParse(joined).success
      ? joined
      : '__invalid__';

  const supabase = await createClient();
  const { user } = await resolveAuthenticatedSessionUser(supabase);
  const view = await loadEdufestPrepView({ userId: user?.id ?? null, path });

  if (view.state === 'page' && view.redirectTo)
    redirect(edufestPrepHref(locale, view.redirectTo));
  if (view.state === 'page' || view.state === 'not-found')
    return <PrepReader locale={locale} view={view} />;
  return <PrepGate locale={locale} path={joined} view={view} />;
}

/** Joins route segments; malformed escapes resolve to an unknown path. */
function decodePrepPath(segments: string[]): string {
  try {
    return segments.map((segment) => decodeURIComponent(segment)).join('/');
  } catch {
    return '__invalid__';
  }
}

export function PrepSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-6xl gap-8 px-4 py-24 md:px-8">
      <div className="hidden h-96 w-60 shrink-0 animate-pulse rounded-lg bg-muted md:block" />
      <div className="flex-1 space-y-4">
        <div className="h-9 w-2/3 animate-pulse rounded-md bg-muted" />
        <div className="h-4 w-full animate-pulse rounded bg-muted" />
        <div className="h-4 w-5/6 animate-pulse rounded bg-muted" />
        <div className="h-4 w-4/6 animate-pulse rounded bg-muted" />
      </div>
    </div>
  );
}
