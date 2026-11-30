import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { getAiCreditGrantLimits } from '@/lib/ai-credit-grants/config';
import {
  authorizeAiCreditGrantRequest,
  currentPeriodEnd,
  getCurrentWorkspaceBalance,
  getRecentLedger,
  getUserNames,
  getWorkspace,
  getWorkspaceMember,
  privateTransport,
  searchWorkspaceMembers,
  searchWorkspaces,
} from '@/lib/ai-credit-grants/server';
import { listWorkspaceAiCreditGrants } from '@/lib/ai-credit-grants/service';
import { memberLabel, resolveGrantTarget } from '@/lib/ai-credit-grants/target';
import { enforceInfrastructureRootWorkspace } from '../enforce-infrastructure-root';
import { BalanceSection, GrantHistorySection, LedgerSection } from './sections';
import { GrantForm } from './grant-form';
import { WorkspaceSearch } from './workspace-search';

export const metadata: Metadata = {
  title: 'AI Credit Grants',
  description: 'Add AI credits to any workspace in Tuturuuu Infrastructure.',
};

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{
    q?: string | string[];
    ws?: string | string[];
    member?: string | string[];
    mq?: string | string[];
  }>;
}

function single(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value)?.slice(0, 200) ?? '';
}

export default async function AiCreditGrantsPage({
  params,
  searchParams,
}: Props) {
  await connection();
  const { wsId } = await params;
  await enforceInfrastructureRootWorkspace(wsId);

  const auth = await authorizeAiCreditGrantRequest();
  if (!auth.ok) notFound();

  const { sbAdmin } = auth;
  const search = await searchParams;
  const query = single(search.q);
  const selectedId = single(search.ws);
  const memberParam = single(search.member) || null;
  const memberQuery = single(search.mq);
  const t = await getTranslations('ai-credit-grants');
  const transport = privateTransport(sbAdmin);

  const [results, workspace] = await Promise.all([
    searchWorkspaces(sbAdmin, query),
    selectedId ? getWorkspace(sbAdmin, selectedId) : null,
  ]);

  const [ledger, history, tier] = await Promise.all([
    workspace ? getRecentLedger(sbAdmin, workspace.id) : [],
    listWorkspaceAiCreditGrants(transport, workspace?.id ?? null, 50),
    workspace
      ? sbAdmin
          .rpc('_resolve_workspace_tier', { p_ws_id: workspace.id })
          .then(({ data }) => data ?? null)
      : null,
  ]);

  // FREE-tier members spend from their own balances: grant to one of them.
  const free = workspace !== null && tier === 'FREE';
  const [members, requested, creator] = await Promise.all([
    free ? searchWorkspaceMembers(sbAdmin, workspace.id, memberQuery) : [],
    free && memberParam
      ? getWorkspaceMember(sbAdmin, workspace.id, memberParam)
      : null,
    free && !memberParam && workspace.creator_id
      ? getWorkspaceMember(sbAdmin, workspace.id, workspace.creator_id)
      : null,
  ]);
  const target = resolveGrantTarget(tier, {
    members,
    requestedId: memberParam,
    requested,
    creator,
  });
  const member = target.kind === 'member' ? target.selected : null;
  // With no member to grant to, a FREE workspace has no receiving balance.
  const balance =
    workspace && (target.kind === 'workspace' || member)
      ? await getCurrentWorkspaceBalance(sbAdmin, workspace.id, member?.id)
      : null;
  const recipient =
    target.kind === 'workspace'
      ? t('recipient_workspace')
      : member
        ? t('recipient_member', { name: memberLabel(member) })
        : null;

  const actorNames = await getUserNames(
    sbAdmin,
    history.status === 'ready'
      ? history.grants.flatMap((g) =>
          g.user_id ? [g.granted_by, g.user_id] : [g.granted_by]
        )
      : []
  );

  return (
    <div className="mx-auto max-w-5xl space-y-8 pb-8">
      <header className="space-y-1">
        <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground text-sm">{t('description')}</p>
      </header>

      <WorkspaceSearch
        query={query}
        results={results}
        selectedId={workspace?.id ?? null}
      />

      {workspace && (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="space-y-8">
            <BalanceSection
              workspace={workspace}
              balance={balance}
              tier={tier}
              recipient={recipient}
            />
            <GrantForm
              key={workspace.id}
              workspace={{ id: workspace.id, name: workspace.name }}
              limits={getAiCreditGrantLimits()}
              periodEnd={balance?.period_end ?? currentPeriodEnd()}
              tier={tier}
              recipient={recipient}
              target={
                target.kind === 'workspace'
                  ? {
                      kind: 'workspace',
                      memberConflict: target.memberConflict,
                    }
                  : {
                      kind: 'member',
                      members: target.members,
                      selectedId: member?.id ?? null,
                      missing: target.missing,
                      query: memberQuery,
                    }
              }
            />
          </div>
          <LedgerSection entries={ledger} />
        </div>
      )}

      <GrantHistorySection
        history={history}
        actorNames={actorNames}
        scoped={workspace !== null}
      />
    </div>
  );
}
