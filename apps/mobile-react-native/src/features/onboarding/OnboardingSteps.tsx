import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  ListRow,
  Section,
  Switch,
  Tabs,
  Text,
  TextField,
  useTheme,
  type SorbetHueName,
} from '../../ui';
import type { ThemeModePreference } from '../settings/types';

export type OnboardingStepIndex = 0 | 1 | 2 | 3;
export type OnboardingSpaceChoice = 'justMe' | 'withTeam';
export type OnboardingInterestId =
  | 'calendar'
  | 'tasks'
  | 'chat'
  | 'education'
  | 'finance'
  | 'mira';
export type OnboardingNextAction = 'task' | 'calendar' | 'notifications';

export interface OnboardingPendingInvite {
  id: string;
  workspaceName: string;
  inviterName?: string | null;
  joined?: boolean;
  joining?: boolean;
}

export interface OnboardingValues {
  displayName: string;
  avatarUrl?: string | null;
  language: 'en' | 'vi';
  themeMode: ThemeModePreference;
  spaceChoice: OnboardingSpaceChoice;
  workspaceName: string;
  interests: readonly OnboardingInterestId[];
  readyWorkspaceName?: string | null;
}

export function ProfileStepBody({
  locale,
  values,
  nameError,
  photoError,
  disabled = false,
  onChange,
  onChangePhoto,
}: {
  locale: Locale;
  values: OnboardingValues;
  nameError?: string | null;
  photoError?: string | null;
  disabled?: boolean;
  onChange: (next: OnboardingValues) => void;
  onChangePhoto?: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View style={{ gap: theme.space['4'] }}>
      <View style={{ gap: theme.space['1'] }}>
        <Text variant="title">{m.onboardingProfileTitle}</Text>
        <Text variant="body-sm" tone="muted">
          {m.onboardingProfileSubtitle}
        </Text>
      </View>

      <View style={[styles.profileRow, { gap: theme.space['3'] }]}>
        <Avatar
          name={values.displayName || m.commonUser}
          uri={values.avatarUrl}
          size={56}
        />
        {onChangePhoto ? (
          <Button
            testID="onboarding-change-photo"
            label={m.onboardingChangePhoto}
            size="sm"
            variant="outline"
            disabled={disabled}
            onPress={onChangePhoto}
          />
        ) : null}
      </View>

      <TextField
        testID="onboarding-display-name"
        label={m.onboardingDisplayName}
        value={values.displayName}
        onChangeText={(displayName) => onChange({ ...values, displayName })}
        placeholder={m.onboardingDisplayNamePlaceholder}
        errorText={nameError ?? undefined}
        editable={!disabled}
      />

      {photoError ? <Banner tone="error" title={photoError} /> : null}

      <Section>
        <View style={{ padding: theme.space['4'], gap: theme.space['3'] }}>
          <View style={{ gap: theme.space['1.5'] }}>
            <Text variant="ui-sm">{m.onboardingLanguage}</Text>
            <Tabs<'en' | 'vi'>
              testID="onboarding-language"
              value={values.language}
              onChange={(language) => onChange({ ...values, language })}
              items={[
                { key: 'en', label: m.settingsLanguageEnglish },
                { key: 'vi', label: m.settingsLanguageVietnamese },
              ]}
            />
          </View>
          <View style={{ gap: theme.space['1.5'] }}>
            <Text variant="ui-sm">{m.onboardingAppearance}</Text>
            <Tabs<ThemeModePreference>
              testID="onboarding-appearance"
              value={values.themeMode}
              onChange={(themeMode) => onChange({ ...values, themeMode })}
              items={[
                { key: 'light', label: m.onboardingThemeLight },
                { key: 'dark', label: m.onboardingThemeDark },
                { key: 'system', label: m.onboardingThemeAuto },
              ]}
            />
          </View>
          <Switch
            testID="onboarding-product-news"
            label={m.onboardingProductNews}
            description={m.onboardingProductNewsSoon}
            value={false}
            disabled
            onValueChange={() => {}}
          />
        </View>
      </Section>
    </View>
  );
}

export function SpaceStepBody({
  locale,
  values,
  invite,
  spaceError,
  disabled = false,
  onChange,
  onJoinInvite,
}: {
  locale: Locale;
  values: OnboardingValues;
  invite?: OnboardingPendingInvite | null;
  spaceError?: string | null;
  disabled?: boolean;
  onChange: (next: OnboardingValues) => void;
  onJoinInvite?: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View style={{ gap: theme.space['4'] }}>
      <View style={{ gap: theme.space['1'] }}>
        <Text variant="title">{m.onboardingSpaceTitle}</Text>
        <Text variant="body-sm" tone="muted">
          {m.onboardingSpaceSubtitle}
        </Text>
      </View>

      {invite ? (
        <Card testID="onboarding-invite">
          <View style={[styles.inviteRow, { gap: theme.space['3'] }]}>
            <Avatar name={invite.workspaceName} size={40} />
            <View style={styles.flex}>
              <Text variant="ui">{invite.workspaceName}</Text>
              <Text variant="body-sm" tone="muted">
                {invite.inviterName
                  ? formatMessage(m.onboardingInvitedBy, {
                      name: invite.inviterName,
                    })
                  : m.onboardingInvitePending}
              </Text>
            </View>
            <Button
              testID="onboarding-invite-join"
              label={invite.joined ? m.onboardingJoined : m.onboardingJoin}
              size="sm"
              variant={invite.joined ? 'secondary' : 'primary'}
              disabled={Boolean(invite.joined || invite.joining)}
              loading={Boolean(invite.joining)}
              onPress={onJoinInvite}
            />
          </View>
        </Card>
      ) : null}

      <Section>
        <ListRow
          testID="onboarding-space-just-me"
          title={m.onboardingJustMe}
          subtitle={m.onboardingJustMeSubtitle}
          leadingIcon="person-outline"
          selected={values.spaceChoice === 'justMe'}
          divider
          onPress={() => onChange({ ...values, spaceChoice: 'justMe' })}
        />
        <ListRow
          testID="onboarding-space-team"
          title={m.onboardingWithTeam}
          subtitle={m.onboardingWithTeamSubtitle}
          leadingIcon="people-outline"
          selected={values.spaceChoice === 'withTeam'}
          onPress={() => onChange({ ...values, spaceChoice: 'withTeam' })}
        />
      </Section>

      {values.spaceChoice === 'withTeam' ? (
        <TextField
          testID="onboarding-workspace-name"
          label={m.onboardingWorkspaceName}
          value={values.workspaceName}
          onChangeText={(workspaceName) =>
            onChange({ ...values, workspaceName })
          }
          placeholder={m.onboardingWorkspaceNamePlaceholder}
          errorText={spaceError ?? undefined}
          editable={!disabled}
        />
      ) : spaceError ? (
        <Banner tone="error" title={spaceError} />
      ) : null}

      <Text variant="small" tone="muted">
        {m.onboardingSpaceHelp}
      </Text>
    </View>
  );
}

export function InterestsStepBody({
  locale,
  selected,
  onToggle,
}: {
  locale: Locale;
  selected: readonly OnboardingInterestId[];
  onToggle: (id: OnboardingInterestId) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  const tiles: readonly {
    id: OnboardingInterestId;
    chip: string;
    label: string;
    tone: SorbetHueName;
  }[] = [
    {
      id: 'calendar',
      chip: m.onboardingAppCalendar,
      label: m.onboardingInterestCalendar,
      tone: 'blue',
    },
    {
      id: 'tasks',
      chip: m.onboardingAppTasks,
      label: m.onboardingInterestTasks,
      tone: 'green',
    },
    {
      id: 'chat',
      chip: m.onboardingAppChat,
      label: m.onboardingInterestChat,
      tone: 'orange',
    },
    {
      id: 'education',
      chip: m.onboardingAppEducation,
      label: m.onboardingInterestEducation,
      tone: 'pink',
    },
    {
      id: 'finance',
      chip: m.onboardingAppFinance,
      label: m.onboardingInterestFinance,
      tone: 'gray',
    },
    {
      id: 'mira',
      chip: m.onboardingAppMira,
      label: m.onboardingInterestMira,
      tone: 'purple',
    },
  ];

  return (
    <View style={{ gap: theme.space['4'] }}>
      <View style={{ gap: theme.space['1'] }}>
        <Text variant="title">{m.onboardingInterestsTitle}</Text>
        <Text variant="body-sm" tone="muted">
          {m.onboardingInterestsSubtitle}
        </Text>
      </View>

      <View
        accessibilityLabel={m.onboardingInterestsGroup}
        style={[styles.grid, { gap: theme.space['2'] }]}
      >
        {tiles.map((tile) => {
          const isSelected = selected.includes(tile.id);
          return (
            <Card
              key={tile.id}
              testID={`onboarding-interest-${tile.id}`}
              onPress={() => onToggle(tile.id)}
              accessibilityLabel={`${tile.chip}: ${tile.label}`}
              style={[
                styles.tile,
                {
                  borderColor: isSelected
                    ? theme.colors.ring
                    : theme.colors.border,
                  borderWidth: isSelected ? theme.focus.width : 1,
                  backgroundColor: isSelected
                    ? theme.colors.accent
                    : theme.colors.surface,
                  gap: theme.space['2'],
                },
              ]}
            >
              <Badge label={tile.chip} tone={tile.tone} />
              <Text variant="ui-sm">{tile.label}</Text>
            </Card>
          );
        })}
      </View>
    </View>
  );
}

export function DoneStepBody({
  locale,
  displayName,
  readyWorkspaceName,
  onSelectNext,
}: {
  locale: Locale;
  displayName: string;
  readyWorkspaceName?: string | null;
  onSelectNext: (action: OnboardingNextAction) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const firstWord = displayName.trim().split(/\s+/)[0] ?? '';

  return (
    <View style={{ gap: theme.space['4'] }}>
      <View style={{ gap: theme.space['1'] }}>
        <Text variant="title">
          {firstWord
            ? formatMessage(m.onboardingDoneTitle, { name: firstWord })
            : m.onboardingDoneTitleNoName}
        </Text>
        {readyWorkspaceName?.trim() ? (
          <Text variant="body-sm" tone="muted">
            {formatMessage(m.onboardingDoneSubtitle, {
              workspace: readyWorkspaceName.trim(),
            })}
          </Text>
        ) : null}
      </View>

      <Section>
        <ListRow
          testID="onboarding-next-task"
          title={m.onboardingNextTask}
          leadingIcon="checkmark-outline"
          leadingTone="green"
          showChevron
          divider
          onPress={() => onSelectNext('task')}
        />
        <ListRow
          testID="onboarding-next-calendar"
          title={m.onboardingNextCalendar}
          leadingIcon="calendar-outline"
          leadingTone="blue"
          showChevron
          divider
          onPress={() => onSelectNext('calendar')}
        />
        <ListRow
          testID="onboarding-next-notifications"
          title={m.onboardingNextNotifications}
          leadingIcon="notifications-outline"
          leadingTone="orange"
          showChevron
          onPress={() => onSelectNext('notifications')}
        />
      </Section>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  profileRow: { flexDirection: 'row', alignItems: 'center' },
  inviteRow: { flexDirection: 'row', alignItems: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: { width: '48%', minHeight: 96, justifyContent: 'space-between' },
});
