'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Bot, Inbox, Mail, Route, Tag, Users } from '@tuturuuu/icons';
import {
  getMailCatchAllConfiguration,
  getMailMailboxSettings,
  listMailDomains,
  listMailMailboxMembers,
  type MailMailbox,
  updateMailCatchAllConfiguration,
  updateMailMailboxSettings,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  SettingsSection,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Dialog } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { parseAsString, useQueryState } from 'nuqs';
import { useEffect, useMemo, useState } from 'react';
import { MailAccountsSettings } from './mail-accounts-settings';
import { MailAutomationSettings } from './mail-automation-settings';
import { MailBlockedSenderSettings } from './mail-blocked-sender-settings';
import { MailContentState } from './mail-content-state';
import { MailGroupSettings } from './mail-group-settings';
import { MailLabelSettings } from './mail-label-settings';
import { MailMemberSettings } from './mail-member-settings';
import { MailReadingSettings } from './mail-reading-settings';
import {
  isMailSharedSettingsTab,
  MailSharedSettingsPanels,
  useMailSharedSettingsNav,
} from './mail-settings-shared';
import { MailSettingsShell } from './mail-settings-shell';
import { MailSignaturePreview } from './mail-signature-preview';
import { useMailBootstrap } from './use-mail-bootstrap';

export function MailSettingsDialog({
  mailbox,
  onOpenChange,
  onSelectMailbox,
  open,
  workspaceId,
}: {
  mailbox: MailMailbox | null;
  onOpenChange: (open: boolean) => void;
  onSelectMailbox: (mailboxId: string) => void;
  open: boolean;
  workspaceId: string;
}) {
  const t = useTranslations('mail');
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('identity');
  const [, setPersistedTab] = useQueryState(
    'mailSettingsTab',
    parseAsString.withOptions({
      history: 'replace',
      shallow: true,
      scroll: false,
    })
  );
  const [senderName, setSenderName] = useState('');
  const [signatureText, setSignatureText] = useState('');
  const [signatureHtml, setSignatureHtml] = useState('');
  const [outboundProvider, setOutboundProvider] = useState('default');
  const [aiInstructions, setAiInstructions] = useState('');
  const [autoDraftEnabled, setAutoDraftEnabled] = useState(false);
  const [domainId, setDomainId] = useState<string | null>(null);
  const [targetMailboxId, setTargetMailboxId] = useState<string | null>(null);
  const [catchAllEnabled, setCatchAllEnabled] = useState(false);
  const [catchAllAutoDraft, setCatchAllAutoDraft] = useState(false);
  const usesManagedIdentity = mailbox?.type === 'personal';
  const personalMailboxId = useMailBootstrap(workspaceId).data?.mailboxes.find(
    ({ type }) => type === 'personal'
  )?.id;
  const openTab = (next: string) => {
    setTab(next);
    void setPersistedTab(next);
  };

  const settingsQuery = useQuery({
    enabled: open && Boolean(mailbox),
    queryFn: () => getMailMailboxSettings(workspaceId, mailbox?.id ?? ''),
    queryKey: ['mail', workspaceId, mailbox?.id, 'settings'],
  });
  const membersQuery = useQuery({
    enabled: open && Boolean(mailbox) && tab === 'members',
    queryFn: () => listMailMailboxMembers(workspaceId, mailbox?.id ?? ''),
    queryKey: ['mail', workspaceId, mailbox?.id, 'members'],
  });
  const domainsQuery = useQuery({
    enabled: open,
    queryFn: () => listMailDomains(),
    queryKey: ['mail', 'operator-domains'],
    retry: false,
  });
  const catchAllQuery = useQuery({
    enabled: open && Boolean(domainId) && tab === 'delivery',
    queryFn: () => getMailCatchAllConfiguration(domainId ?? ''),
    queryKey: ['mail', 'catch-all', domainId],
    retry: false,
  });

  useEffect(() => {
    const settings = settingsQuery.data?.settings;
    if (!settings) return;
    setSenderName(settings.senderName);
    setSignatureText(settings.signatureText ?? '');
    setSignatureHtml(settings.signatureHtml ?? '');
    setOutboundProvider(settings.outboundProviderOverride ?? 'default');
    setAiInstructions(settings.aiInstructions);
    setAutoDraftEnabled(settings.autoDraftEnabled);
  }, [settingsQuery.data]);
  useEffect(() => {
    if (domainId || !domainsQuery.data?.domains.length) return;
    const pilot =
      domainsQuery.data.domains.find(
        (domain) => domain.id === mailbox?.domainId
      ) ?? domainsQuery.data.domains[0];
    setDomainId(pilot?.id ?? null);
  }, [domainId, domainsQuery.data, mailbox?.domainId]);
  useEffect(() => {
    if (!catchAllQuery.data) return;
    setTargetMailboxId(catchAllQuery.data.targetMailboxId);
    setCatchAllEnabled(catchAllQuery.data.enabled);
    setCatchAllAutoDraft(catchAllQuery.data.autoDraftEnabled);
  }, [catchAllQuery.data]);

  const saveSettings = useMutation({
    onError: () => toast.error(t('settings_save_failed')),
    mutationFn: () =>
      updateMailMailboxSettings(workspaceId, mailbox?.id ?? '', {
        aiInstructions,
        autoDraftEnabled,
        outboundProviderOverride:
          outboundProvider === 'default'
            ? null
            : (outboundProvider as 'cloudflare' | 'ses'),
        ...(usesManagedIdentity ? {} : { senderName }),
        signatureHtml: signatureHtml || null,
        signatureText: signatureText || null,
      }),
    onSuccess: async () => {
      toast.success(t('settings_saved'));
      await queryClient.invalidateQueries({ queryKey: ['mail', workspaceId] });
    },
  });
  const saveCatchAll = useMutation({
    onError: () => toast.error(t('settings_save_failed')),
    mutationFn: () =>
      updateMailCatchAllConfiguration(domainId ?? '', {
        autoDraftEnabled: catchAllAutoDraft,
        enabled: catchAllEnabled,
        targetMailboxId,
      }),
    onSuccess: async () => {
      toast.success(t('settings_saved'));
      await queryClient.invalidateQueries({
        queryKey: ['mail', 'catch-all', domainId],
      });
    },
  });

  const operator = Boolean(domainsQuery.data?.domains);
  const settings = settingsQuery.data?.settings;
  const settingsDirty = Boolean(
    settings &&
    (senderName !== settings.senderName ||
      signatureText !== (settings.signatureText ?? '') ||
      signatureHtml !== (settings.signatureHtml ?? '') ||
      outboundProvider !== (settings.outboundProviderOverride ?? 'default') ||
      aiInstructions !== settings.aiInstructions ||
      autoDraftEnabled !== settings.autoDraftEnabled)
  );
  const catchAllDirty = Boolean(
    catchAllQuery.data &&
    (targetMailboxId !== catchAllQuery.data.targetMailboxId ||
      catchAllEnabled !== catchAllQuery.data.enabled ||
      catchAllAutoDraft !== catchAllQuery.data.autoDraftEnabled)
  );
  const sharedNavItems = useMailSharedSettingsNav();
  const isSharedTab = isMailSharedSettingsTab(sharedNavItems, tab);
  const navItems = useMemo(
    () => [
      {
        items: [
          {
            description: t('accounts_description'),
            icon: Inbox,
            label: t('accounts'),
            name: 'source',
          },
          {
            description: t('reading_settings_description'),
            icon: Mail,
            label: t('reading_settings'),
            name: 'reading',
          },
          {
            description: t('identity_description'),
            icon: Mail,
            label: t('identity'),
            name: 'identity',
          },
          {
            description: t('automation_description'),
            icon: Bot,
            label: t('automation'),
            name: 'automation',
          },
          {
            description: t('labels_settings_description'),
            icon: Tag,
            label: t('labels'),
            name: 'labels',
          },
          {
            description: t('members_description'),
            icon: Users,
            label: t('members'),
            name: 'members',
          },
          {
            description: t('blocked_senders.description'),
            icon: Ban,
            label: t('blocked_senders.title'),
            name: 'blocked-senders',
          },
          {
            description: t('delivery_description'),
            disabled: !operator,
            icon: Route,
            label: t('delivery'),
            name: 'delivery',
          },
        ],
        label: t('title'),
      },
      ...sharedNavItems,
    ],
    [operator, sharedNavItems, t]
  );

  const activeQuery =
    tab === 'delivery'
      ? catchAllQuery
      : tab === 'members'
        ? membersQuery
        : settingsQuery;
  const settingsUnavailable =
    !isSharedTab &&
    tab !== 'source' &&
    tab !== 'reading' &&
    tab !== 'labels' &&
    tab !== 'blocked-senders' &&
    (activeQuery.isLoading || activeQuery.isError);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <MailSettingsShell
        activeTab={tab}
        keyboardNavigation
        navItems={navItems}
        onActiveTabChange={setTab}
      >
        <div className="space-y-8">
          {settingsUnavailable ? (
            <MailContentState
              kind={activeQuery.isError ? 'error' : 'loading'}
              onAction={
                activeQuery.isError
                  ? () => void activeQuery.refetch()
                  : undefined
              }
            />
          ) : null}
          <div hidden={settingsUnavailable} className="space-y-8">
            {isSharedTab ? (
              <MailSharedSettingsPanels
                activeTab={tab}
                workspaceId={workspaceId}
              />
            ) : null}
            {tab === 'source' ? (
              <MailAccountsSettings
                onOpenMailboxSettings={(mailboxId) => {
                  onSelectMailbox(mailboxId);
                  openTab('identity');
                }}
                onSharedMailboxCreated={(mailboxId) => {
                  onSelectMailbox(mailboxId);
                  openTab('members');
                }}
                workspaceId={workspaceId}
              />
            ) : null}
            {tab === 'reading' ? <MailReadingSettings /> : null}
            {tab === 'identity' ? (
              <SettingsSection>
                <SettingItemTab
                  description={
                    usesManagedIdentity ? t('sender_name_managed') : undefined
                  }
                  title={t('sender_name')}
                  controlWidth="xl"
                >
                  <Input
                    aria-label={t('sender_name')}
                    disabled={usesManagedIdentity}
                    onChange={(event) => setSenderName(event.target.value)}
                    placeholder={t('sender_name_placeholder')}
                    readOnly={usesManagedIdentity}
                    value={senderName}
                  />
                </SettingItemTab>
                <SettingItemTab
                  layout="stacked"
                  description={t('signature_description')}
                  title={t('signature')}
                >
                  <Tabs defaultValue="plain">
                    <TabsList className="grid w-full grid-cols-3">
                      <TabsTrigger value="plain">
                        {t('signature_plain_text')}
                      </TabsTrigger>
                      <TabsTrigger value="html">
                        {t('signature_html')}
                      </TabsTrigger>
                      <TabsTrigger value="preview">
                        {t('signature_preview')}
                      </TabsTrigger>
                    </TabsList>
                    <TabsContent value="plain">
                      <Textarea
                        className="min-h-40 resize-y"
                        aria-label={t('signature_plain_text')}
                        onChange={(event) =>
                          setSignatureText(event.target.value)
                        }
                        placeholder={t('signature_plain_text_placeholder')}
                        value={signatureText}
                      />
                    </TabsContent>
                    <TabsContent value="html">
                      <Textarea
                        className="min-h-40 resize-y font-mono text-xs"
                        aria-label={t('signature_html')}
                        onChange={(event) =>
                          setSignatureHtml(event.target.value)
                        }
                        placeholder={t('signature_html_placeholder')}
                        value={signatureHtml}
                      />
                    </TabsContent>
                    <TabsContent value="preview">
                      <MailSignaturePreview
                        emptyLabel={t('signature_preview_empty')}
                        html={signatureHtml}
                        text={signatureText}
                        title={t('signature_preview_title')}
                      />
                    </TabsContent>
                  </Tabs>
                </SettingItemTab>
                <SettingItemTab
                  title={t('outbound_provider')}
                  controlWidth="md"
                >
                  <Select
                    onValueChange={setOutboundProvider}
                    value={outboundProvider}
                  >
                    <SelectTrigger aria-label={t('outbound_provider')}>
                      <SelectValue
                        placeholder={t('outbound_provider_placeholder')}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">
                        {t('domain_default')}
                      </SelectItem>
                      <SelectItem value="cloudflare">Cloudflare</SelectItem>
                      <SelectItem value="ses">AWS SES</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingItemTab>
                <SettingsSectionFooter>
                  <Button
                    disabled={saveSettings.isPending || !settingsDirty}
                    onClick={() => saveSettings.mutate()}
                  >
                    {t('save')}
                  </Button>
                </SettingsSectionFooter>
              </SettingsSection>
            ) : null}
            {tab === 'automation' ? (
              <>
                {mailbox && !mailbox.groupPolicy && settings && (
                  <MailAutomationSettings
                    key={`${mailbox.id}:${JSON.stringify(settings.automation)}`}
                    mailbox={mailbox}
                    settings={settings}
                    workspaceId={workspaceId}
                  />
                )}
                <SettingsSection>
                  <SettingItemTab layout="stacked" title={t('ai_instructions')}>
                    <Textarea
                      className="min-h-44"
                      aria-label={t('ai_instructions')}
                      onChange={(event) =>
                        setAiInstructions(event.target.value)
                      }
                      placeholder={t('ai_instructions_placeholder')}
                      value={aiInstructions}
                    />
                  </SettingItemTab>
                  <ToggleRow
                    checked={autoDraftEnabled}
                    description={t('auto_draft_description')}
                    label={t('automatic_drafts')}
                    onCheckedChange={setAutoDraftEnabled}
                  />
                  <SettingsSectionMessage className="py-3">
                    {t('drafts_never_send')}
                  </SettingsSectionMessage>
                  <SettingsSectionFooter>
                    <Button
                      disabled={saveSettings.isPending || !settingsDirty}
                      onClick={() => saveSettings.mutate()}
                    >
                      {t('save')}
                    </Button>
                  </SettingsSectionFooter>
                </SettingsSection>
              </>
            ) : null}
            {tab === 'labels' && mailbox ? (
              <MailLabelSettings
                automaticSuggestions={settings?.labelSuggestions ?? []}
                canManage={mailbox.role === 'owner' || mailbox.role === 'admin'}
                mailboxId={mailbox.id}
                workspaceId={workspaceId}
              />
            ) : null}
            {tab === 'blocked-senders' && mailbox ? (
              <MailBlockedSenderSettings
                canManage={['owner', 'admin'].includes(mailbox.role)}
                key={mailbox.id}
                mailboxId={mailbox.id}
                workspaceId={workspaceId}
              />
            ) : null}
            {tab === 'members' &&
            mailbox?.groupPolicy &&
            ['owner', 'admin'].includes(mailbox.role) ? (
              <MailGroupSettings
                key={`${mailbox.id}:${JSON.stringify(settingsQuery.data?.settings.groupPolicy)}`}
                mailboxId={mailbox.id}
                workspaceId={workspaceId}
                policy={settingsQuery.data?.settings.groupPolicy}
              />
            ) : null}
            {tab === 'members' && mailbox ? (
              <MailMemberSettings
                key={mailbox.id}
                mailbox={mailbox}
                members={membersQuery.data?.members ?? []}
                onDeleted={() => {
                  if (personalMailboxId) onSelectMailbox(personalMailboxId);
                  openTab('source');
                }}
                workspaceId={workspaceId}
              />
            ) : null}
            {tab === 'delivery' && operator ? (
              <SettingsSection>
                <SettingItemTab title={t('managed_domain')} controlWidth="md">
                  <Select
                    onValueChange={setDomainId}
                    value={domainId ?? undefined}
                  >
                    <SelectTrigger aria-label={t('managed_domain')}>
                      <SelectValue
                        placeholder={t('managed_domain_placeholder')}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {domainsQuery.data?.domains.map((domain) => (
                        <SelectItem key={domain.id} value={domain.id}>
                          {domain.domain}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </SettingItemTab>
                <SettingItemTab
                  title={t('catch_all_mailbox')}
                  controlWidth="md"
                >
                  <Select
                    onValueChange={setTargetMailboxId}
                    value={targetMailboxId ?? undefined}
                  >
                    <SelectTrigger
                      aria-label={t('catch_all_mailbox')}
                      className="min-w-0"
                    >
                      <SelectValue
                        className="min-w-0 overflow-hidden"
                        placeholder={t('select_mailbox')}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {catchAllQuery.data?.eligibleMailboxes.map(
                        (candidate) => (
                          <SelectItem key={candidate.id} value={candidate.id}>
                            {/* One text node so the trigger truncates it on a single line. */}
                            <span className="min-w-0 truncate text-left">
                              {`${candidate.displayName} · ${candidate.address}`}
                            </span>
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                </SettingItemTab>
                <ToggleRow
                  checked={catchAllEnabled}
                  description={t('catch_all_description')}
                  label={t('enable_catch_all')}
                  onCheckedChange={(enabled) => {
                    setCatchAllEnabled(enabled);
                    if (!enabled) setCatchAllAutoDraft(false);
                  }}
                />
                <ToggleRow
                  checked={catchAllAutoDraft}
                  description={t('catch_all_auto_draft_description')}
                  disabled={!catchAllEnabled}
                  label={t('catch_all_auto_drafts')}
                  onCheckedChange={setCatchAllAutoDraft}
                />
                <SettingsSectionFooter>
                  <Button
                    disabled={
                      saveCatchAll.isPending ||
                      !catchAllDirty ||
                      (catchAllEnabled && !targetMailboxId)
                    }
                    onClick={() => saveCatchAll.mutate()}
                  >
                    {t('save')}
                  </Button>
                </SettingsSectionFooter>
              </SettingsSection>
            ) : null}
          </div>
        </div>
      </MailSettingsShell>
    </Dialog>
  );
}

function ToggleRow({
  checked,
  description,
  disabled,
  label,
  onCheckedChange,
}: {
  checked: boolean;
  description: string;
  disabled?: boolean;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <SettingItemTab title={label} description={description}>
      <Switch
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </SettingItemTab>
  );
}
