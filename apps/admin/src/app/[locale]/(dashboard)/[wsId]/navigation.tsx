import { aiProviderAdminEnabled } from '@/lib/infrastructure/ai-provider-admin-flag';
import {
  Activity,
  BarChart3,
  Bell,
  Blocks,
  Bot,
  Building2,
  Calendar,
  CalendarClock,
  Clock,
  Coins,
  Cpu,
  Database,
  ExternalLink,
  FileText,
  Flag,
  FlaskConical,
  GitBranch,
  HeartPulse,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Lock,
  Mail,
  Milestone,
  MessageSquare,
  Monitor,
  Rocket,
  Server,
  Settings,
  ShieldCheck,
  Smartphone,
  UserCog,
  Users,
  Video,
  Wallet,
  Zap,
} from '@tuturuuu/icons';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import {
  ADMIN_ACCESS_SECTIONS,
  type AdminAccessSectionId,
} from '@/lib/admin-access/sections';

export type { NavLink } from '@tuturuuu/ui/custom/navigation';

type Translator = Awaited<ReturnType<typeof getTranslations>>;

export interface InfrastructureNavigationCard {
  description: string;
  href: string;
  icon: ReactNode;
  title: string;
}

const iconClassName = 'h-4 w-4';
const cardIconClassName = 'h-5 w-5 text-primary';

function icon(Icon: typeof LayoutDashboard, className = iconClassName) {
  return <Icon className={className} />;
}

function href(wsId: string, path = '') {
  return `/${wsId}${path}`;
}

function getTopLevelNavigation({
  canGrantAiCredits,
  canManageAccess,
  canManageEasy,
  canManageInternalAccounts,
  canManageMeetEventRooms,
  canOperateMira,
  canViewCosts,
  t,
  wsId,
}: {
  canGrantAiCredits: boolean;
  canManageAccess: boolean;
  canManageEasy: boolean;
  canManageInternalAccounts: boolean;
  canManageMeetEventRooms: boolean;
  canOperateMira: boolean;
  canViewCosts: boolean;
  t: Translator;
  wsId: string;
}): (NavLink | null)[] {
  return [
    {
      href: href(wsId),
      icon: icon(LayoutDashboard),
      matchExact: true,
      title: t('infrastructure-tabs.overview'),
    },
    {
      aliases: [href(wsId, '/fleet/machines/*')],
      href: href(wsId, '/fleet'),
      icon: icon(Server),
      matchExact: true,
      sectionLabel: t('infrastructure-navigation.sections.fleet'),
      title: t('infrastructure-tabs.fleet'),
    },
    {
      href: href(wsId, '/fleet/jobs'),
      icon: icon(ListChecks),
      title: t('infrastructure-tabs.fleet_runs'),
    },
    {
      href: href(wsId, '/devboxes'),
      icon: icon(Settings),
      title: t('infrastructure-tabs.devboxes'),
    },
    {
      href: href(wsId, '/monitoring'),
      icon: icon(Activity),
      sectionLabel: t('infrastructure-navigation.sections.operate'),
      title: t('infrastructure-tabs.monitoring'),
      children: [
        {
          href: href(wsId, '/monitoring'),
          icon: icon(LayoutDashboard),
          matchExact: true,
          title: t('infrastructure-tabs.monitoring_overview'),
        },
        {
          href: href(wsId, '/monitoring/analytics'),
          icon: icon(BarChart3),
          title: t('infrastructure-tabs.monitoring_analytics'),
        },
        {
          href: href(wsId, '/monitoring/observability'),
          icon: icon(Activity),
          title: t('infrastructure-tabs.monitoring_observability'),
        },
        // Costs needs finance access as well, like its page and API.
        ...(canViewCosts
          ? [
              {
                href: href(wsId, '/costs'),
                icon: icon(Wallet),
                title: t('infrastructure-tabs.costs'),
              },
            ]
          : []),
        {
          href: href(wsId, '/monitoring/resources'),
          icon: icon(Server),
          title: t('infrastructure-tabs.monitoring_resources'),
        },
        {
          href: href(wsId, '/monitoring/deployments'),
          icon: icon(Rocket),
          title: t('infrastructure-navigation.items.monitoring_deployments'),
        },
        {
          href: href(wsId, '/monitoring/rollouts'),
          icon: icon(GitBranch),
          title: t('infrastructure-tabs.monitoring_rollouts'),
        },
        {
          href: href(wsId, '/monitoring/health'),
          icon: icon(HeartPulse),
          title: t('infrastructure-tabs.monitoring_health'),
        },
        {
          href: href(wsId, '/monitoring/requests'),
          icon: icon(FileText),
          title: t('infrastructure-tabs.monitoring_requests'),
        },
        {
          href: href(wsId, '/monitoring/logs'),
          icon: icon(FileText),
          title: t('infrastructure-tabs.monitoring_logs'),
        },
        {
          href: href(wsId, '/monitoring/cron'),
          icon: icon(Clock),
          title: t('infrastructure-tabs.monitoring_cron'),
        },
        {
          href: href(wsId, '/monitoring/projects'),
          icon: icon(Building2),
          title: t('infrastructure-tabs.monitoring_projects'),
        },
        {
          href: href(wsId, '/monitoring/stress-tests'),
          icon: icon(Cpu),
          title: t('infrastructure-tabs.monitoring_stress_tests'),
        },
        {
          href: href(wsId, '/monitoring/watcher-logs'),
          icon: icon(FileText),
          title: t('infrastructure-tabs.monitoring_watcher_logs'),
        },
        {
          href: href(wsId, '/realtime'),
          icon: icon(Zap),
          title: t('infrastructure-tabs.realtime'),
        },
      ],
    },
    {
      href: href(wsId, '/desktop-deployment'),
      icon: icon(Rocket),
      title: t('infrastructure-navigation.groups.delivery.title'),
      children: [
        {
          href: href(wsId, '/production'),
          icon: icon(Globe),
          title: t('infrastructure-tabs.production'),
        },
        {
          href: href(wsId, '/roadmap'),
          icon: icon(Milestone),
          title: t('infrastructure-tabs.roadmap'),
        },
        {
          href: href(wsId, '/deployments'),
          icon: icon(GitBranch),
          title: t('infrastructure-tabs.deployments'),
        },
        {
          href: href(wsId, '/desktop-deployment'),
          icon: icon(Monitor),
          title: t('infrastructure-tabs.desktop_deployment'),
        },
        {
          href: href(wsId, '/mobile-deployment'),
          icon: icon(Smartphone),
          title: t('infrastructure-tabs.mobile_deployment'),
        },
        {
          href: href(wsId, '/mobile-versions'),
          icon: icon(Smartphone),
          title: t('infrastructure-tabs.mobile_versions'),
        },
        {
          href: href(wsId, '/feature-flags'),
          icon: icon(Flag),
          title: t('infrastructure-tabs.feature_flags'),
        },
        {
          href: href(wsId, '/migrations'),
          icon: icon(Database),
          title: t('workspace-settings-layout.migrations'),
        },
        {
          href: href(wsId, '/github-bot'),
          icon: icon(Bot),
          title: t('infrastructure-tabs.github_bot'),
        },
      ],
    },
    {
      href: href(wsId, '/external-apps'),
      icon: icon(ExternalLink),
      title: t('infrastructure-navigation.groups.integrations.title'),
      children: [
        {
          aliases: [href(wsId, '/external-apps/approve')],
          href: href(wsId, '/external-apps'),
          icon: icon(ExternalLink),
          title: t('infrastructure-tabs.external_apps'),
        },
        {
          href: href(wsId, '/external-chat-lab'),
          icon: icon(MessageSquare),
          title: t('external-chat-lab.navigation'),
        },
        {
          href: href(wsId, '/app-coordination'),
          icon: icon(Settings),
          title: t('infrastructure-tabs.app_coordination'),
        },
        {
          href: href(wsId, '/calendar-sync'),
          icon: icon(Calendar),
          title: t('infrastructure-navigation.items.calendar_sync'),
        },
        {
          href: href(wsId, '/cron/whitelist/domains'),
          icon: icon(Clock),
          title: t('infrastructure-tabs.managed_cron_whitelisted_domains'),
        },
      ],
    },
    {
      href: href(wsId, '/abuse-intelligence'),
      icon: icon(ShieldCheck),
      sectionLabel: t('infrastructure-navigation.sections.govern'),
      title: t('infrastructure-navigation.groups.security.title'),
      children: [
        {
          href: href(wsId, '/abuse-intelligence'),
          icon: icon(ShieldCheck),
          title: t('infrastructure-tabs.abuse_intelligence'),
        },
        {
          href: href(wsId, '/abuse-events'),
          icon: icon(FileText),
          title: t('infrastructure-tabs.abuse_events'),
        },
        {
          href: href(wsId, '/blocked-ips'),
          icon: icon(Lock),
          title: t('infrastructure-tabs.blocked_ips'),
        },
        {
          href: href(wsId, '/rate-limits'),
          icon: icon(Clock),
          title: t('infrastructure-tabs.rate_limits'),
        },
        {
          href: href(wsId, '/rate-limit-appeals'),
          icon: icon(FileText),
          title: t('infrastructure-tabs.rate_limit_appeals'),
        },
        {
          href: href(wsId, '/auth-recovery'),
          icon: icon(Lock),
          title: t('infrastructure-tabs.auth_recovery'),
        },
        {
          href: href(wsId, '/otp-limits'),
          icon: icon(Lock),
          title: t('infrastructure-tabs.otp_limits'),
        },
        {
          href: href(wsId, '/guest-verification'),
          icon: icon(ShieldCheck),
          title: t('infrastructure-tabs.guest_verification'),
        },
      ],
    },
    {
      href: href(wsId, '/ai-agents'),
      icon: icon(Blocks),
      title: t('infrastructure-navigation.groups.ai_operations.title'),
      children: [
        {
          href: href(wsId, '/ai-agents'),
          icon: icon(Bot),
          title: t('infrastructure-tabs.ai_agents'),
        },
        // Mira channels needs root admin and the explicit operator grant.
        ...(canOperateMira
          ? [
              {
                aliases: [href(wsId, '/mira/channels/*')],
                href: href(wsId, '/mira/channels'),
                icon: icon(MessageSquare),
                title: t('infrastructure-tabs.mira_channels'),
              },
            ]
          : []),
        {
          href: href(wsId, '/ai-credits'),
          icon: icon(Zap),
          title: t('infrastructure-tabs.ai_credits'),
        },
        // Credit grants need root membership plus manage_workspace_roles.
        ...(canGrantAiCredits
          ? [
              {
                href: href(wsId, '/credits'),
                icon: icon(Coins),
                title: t('infrastructure-tabs.ai_credit_grants'),
              },
            ]
          : []),
        {
          href: href(wsId, '/ai/studio'),
          icon: icon(Settings),
          title: t('infrastructure-tabs.ai_studio'),
        },
        ...(aiProviderAdminEnabled()
          ? [
              {
                href: href(wsId, '/ai/providers'),
                icon: icon(KeyRound),
                title: t('infrastructure-tabs.ai_providers'),
              },
            ]
          : []),
        {
          href: href(wsId, '/ai/whitelist/emails'),
          icon: icon(Mail),
          title: t('infrastructure-tabs.ai_whitelisted_emails'),
        },
        {
          href: href(wsId, '/ai/whitelist/domains'),
          icon: icon(Globe),
          title: t('infrastructure-navigation.items.ai_whitelisted_domains'),
        },
      ],
    },
    {
      href: href(wsId, '/email-audit'),
      icon: icon(MessageSquare),
      title: t('infrastructure-navigation.groups.communications.title'),
      children: [
        {
          href: href(wsId, '/email-audit'),
          icon: icon(Mail),
          title: t('infrastructure-tabs.email_audit'),
        },
        {
          href: href(wsId, '/email-templates'),
          icon: icon(FileText),
          title: t('infrastructure-tabs.email_templates'),
        },
        {
          href: href(wsId, '/post-email-queue'),
          icon: icon(Clock),
          title: t('infrastructure-tabs.post_email_queue'),
        },
        {
          href: href(wsId, '/email-blacklist'),
          icon: icon(ShieldCheck),
          title: t('infrastructure-tabs.email_blacklist'),
        },
        {
          href: href(wsId, '/push-notifications'),
          icon: icon(Bell),
          title: t('infrastructure-tabs.push_notifications'),
        },
      ],
    },
    // Event rooms are platform-admin only, like their pages and API.
    canManageMeetEventRooms
      ? {
          href: href(wsId, '/meet/event-rooms'),
          icon: icon(Video),
          title: t('infrastructure-navigation.groups.meet.title'),
          children: [
            {
              aliases: [href(wsId, '/meet/event-rooms/*')],
              href: href(wsId, '/meet/event-rooms'),
              icon: icon(CalendarClock),
              title: t('infrastructure-tabs.meet_event_rooms'),
            },
          ],
        }
      : null,
    {
      href: href(wsId, '/users'),
      icon: icon(Users),
      title: t('infrastructure-navigation.groups.platform_admin.title'),
      children: [
        ...(canManageEasy
          ? [
              {
                href: href(wsId, '/easy'),
                icon: icon(Building2),
                title: t('infrastructure-tabs.easy'),
              },
            ]
          : []),
        // Granting Admin access needs root membership plus `admin`.
        ...(canManageAccess
          ? [
              {
                href: href(wsId, '/access'),
                icon: icon(UserCog),
                title: t('infrastructure-tabs.access'),
              },
            ]
          : []),
        ...(canManageAccess &&
        process.env.DESKTOP_CANARY_ACCESS_ENABLED === 'true'
          ? [
              {
                href: href(wsId, '/canary-access'),
                icon: icon(FlaskConical),
                title: t('infrastructure-tabs.canary_access'),
              },
            ]
          : []),
        ...(canManageInternalAccounts
          ? [
              {
                href: href(wsId, '/account-benefits'),
                icon: icon(ShieldCheck),
                title: t('infrastructure-tabs.account_benefits'),
              },
            ]
          : []),
        {
          href: href(wsId, '/users'),
          icon: icon(Users),
          title: t('infrastructure-tabs.users'),
        },
        ...(canManageInternalAccounts
          ? [
              {
                href: href(wsId, '/parley'),
                icon: icon(Users),
                title: t('infrastructure-tabs.parley'),
              },
              {
                href: href(wsId, '/internal-accounts'),
                icon: icon(ShieldCheck),
                title: t('infrastructure-tabs.internal_accounts'),
              },
            ]
          : []),
        {
          href: href(wsId, '/workspaces'),
          icon: icon(Building2),
          title: t('infrastructure-tabs.workspaces'),
        },
        {
          href: href(wsId, '/workspaces/without-managers'),
          icon: icon(ShieldCheck),
          title: t('infrastructure-tabs.workspaces_without_managers'),
        },
        {
          href: href(wsId, '/entity-creation-limits'),
          icon: icon(Settings),
          title: t('infrastructure-tabs.entity_creation_limits'),
        },
        {
          href: href(wsId, '/timezones'),
          icon: icon(Globe),
          title: t('infrastructure-tabs.timezones'),
        },
        {
          href: href(wsId, '/translations'),
          icon: icon(Globe),
          title: t('infrastructure-tabs.translations'),
        },
        {
          aliases: [href(wsId, '/changelog/new'), href(wsId, '/changelog/*')],
          href: href(wsId, '/changelog'),
          icon: icon(History),
          title: t('infrastructure-tabs.changelog'),
        },
        {
          href: href(wsId, '/holidays'),
          icon: icon(Calendar),
          title: t('infrastructure-navigation.items.holidays'),
        },
      ],
    },
  ];
}

export async function getNavigationLinks({
  canGrantAiCredits = false,
  canManageAccess = false,
  canManageEasy = false,
  canManageInternalAccounts = false,
  canManageMeetEventRooms = false,
  canOperateMira = false,
  canViewCosts = false,
  personalOrWsId,
}: {
  canGrantAiCredits?: boolean;
  canManageAccess?: boolean;
  canManageEasy?: boolean;
  canManageInternalAccounts?: boolean;
  canManageMeetEventRooms?: boolean;
  canOperateMira?: boolean;
  canViewCosts?: boolean;
  personalOrWsId: string;
}): Promise<(NavLink | null)[]> {
  const t = await getTranslations();
  return getTopLevelNavigation({
    canGrantAiCredits,
    canManageAccess,
    canManageEasy,
    canManageInternalAccounts,
    canManageMeetEventRooms,
    canOperateMira,
    canViewCosts,
    t,
    wsId: personalOrWsId,
  });
}

const GRANTEE_SECTION_LINKS: Record<
  AdminAccessSectionId,
  { icon: typeof LayoutDashboard; title: string }
> = {
  audit_logs: { icon: History, title: 'infrastructure-tabs.access' },
  billing: { icon: Wallet, title: 'infrastructure-tabs.costs' },
  changelog: { icon: History, title: 'infrastructure-tabs.changelog' },
  deployments: { icon: GitBranch, title: 'infrastructure-tabs.deployments' },
};

/**
 * Navigation for a grantee: only the sections their grants can read, never
 * the root-only entries.
 */
export async function getGranteeNavigationLinks({
  personalOrWsId,
  sections,
}: {
  personalOrWsId: string;
  sections: readonly AdminAccessSectionId[];
}): Promise<NavLink[]> {
  const t = await getTranslations();
  return sections.map((section) => {
    const [page, ...rest] = ADMIN_ACCESS_SECTIONS[section].pages;
    const link = GRANTEE_SECTION_LINKS[section];
    return {
      ...(rest.length > 0
        ? { aliases: rest.map((path) => href(personalOrWsId, path)) }
        : {}),
      href: href(personalOrWsId, page),
      icon: icon(link.icon),
      title: t(link.title as Parameters<Translator>[0]),
    };
  });
}

export async function getInfrastructureNavigationCards({
  wsId,
}: {
  wsId: string;
  personalOrWsId?: string;
  isPersonal?: boolean;
  isTuturuuuUser?: boolean;
}): Promise<InfrastructureNavigationCard[]> {
  const t = await getTranslations();

  return [
    {
      description: t('infrastructure-navigation.groups.monitoring.description'),
      href: href(wsId, '/monitoring'),
      icon: icon(Activity, cardIconClassName),
      title: t('infrastructure-tabs.monitoring'),
    },
    {
      description: t('infrastructure-navigation.groups.operations.description'),
      href: href(wsId, '/migrations'),
      icon: icon(Database, cardIconClassName),
      title: t('infrastructure-tabs.operations'),
    },
    {
      description: t(
        'infrastructure-navigation.groups.ai_operations.description'
      ),
      href: href(wsId, '/ai-agents'),
      icon: icon(Blocks, cardIconClassName),
      title: t('infrastructure-navigation.groups.ai_operations.title'),
    },
    {
      description: t(
        'infrastructure-navigation.groups.communications.description'
      ),
      href: href(wsId, '/email-audit'),
      icon: icon(Mail, cardIconClassName),
      title: t('infrastructure-navigation.groups.communications.title'),
    },
    {
      description: t(
        'infrastructure-navigation.groups.platform_admin.description'
      ),
      href: href(wsId, '/users'),
      icon: icon(Users, cardIconClassName),
      title: t('infrastructure-navigation.groups.platform_admin.title'),
    },
  ];
}
