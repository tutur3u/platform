import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Section,
  Select,
  useSubmitLock,
  useTheme,
  type SelectOption,
} from '../../ui';
import {
  resolveInheritedMode,
  type AudienceMode,
  type AudienceModeLayers,
  type AudienceModeSavePayload,
} from './types';

export interface AudienceModeSettingsSectionProps {
  /** Account + workspace key; changing it clears optimistic choices and errors. */
  scopeKey: string;
  workspaceBound?: boolean;
  isPersonalWorkspace?: boolean;
  canManage?: boolean;
  offline?: boolean;
  personalSyncPending?: boolean;
  layers: AudienceModeLayers;
  locale?: Locale;
  onSavePersonalOverride: (
    payload: AudienceModeSavePayload
  ) => void | Promise<void>;
  onSaveWorkspaceDefault?: (
    payload: AudienceModeSavePayload
  ) => void | Promise<void>;
}

const INHERIT_VALUE = '__inherit__';
type ChoiceValue = typeof INHERIT_VALUE | AudienceMode;

function toChoice(mode: AudienceMode | null): ChoiceValue {
  return mode ?? INHERIT_VALUE;
}

function fromChoice(choice: ChoiceValue): AudienceMode | null {
  return choice === INHERIT_VALUE ? null : choice;
}

export function AudienceModeSettingsSection(
  props: AudienceModeSettingsSectionProps
) {
  return <AudienceModeSettingsSectionInner key={props.scopeKey} {...props} />;
}

function AudienceModeSettingsSectionInner({
  scopeKey,
  workspaceBound = true,
  isPersonalWorkspace = false,
  canManage = false,
  offline = false,
  personalSyncPending = false,
  layers,
  locale = 'en',
  onSavePersonalOverride,
  onSaveWorkspaceDefault,
}: AudienceModeSettingsSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [personalChoice, setPersonalChoice] = useState<ChoiceValue>(
    toChoice(layers.personal)
  );
  const [workspaceChoice, setWorkspaceChoice] = useState<ChoiceValue>(
    toChoice(layers.workspaceDefault)
  );
  const [saveError, setSaveError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const personalWriteVersionRef = useRef(0);
  const workspaceWriteVersionRef = useRef(0);
  const prevLayersPersonalRef = useRef<AudienceMode | null>(layers.personal);
  const prevLayersWorkspaceRef = useRef<AudienceMode | null>(
    layers.workspaceDefault
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const personalLock = useSubmitLock();
  const workspaceLock = useSubmitLock();

  useEffect(() => {
    if (layers.personal === prevLayersPersonalRef.current) return;
    prevLayersPersonalRef.current = layers.personal;
    if (!personalLock.isLocked) {
      setPersonalChoice(toChoice(layers.personal));
    }
  }, [layers.personal, personalLock.isLocked]);

  useEffect(() => {
    if (layers.workspaceDefault === prevLayersWorkspaceRef.current) return;
    prevLayersWorkspaceRef.current = layers.workspaceDefault;
    if (!workspaceLock.isLocked) {
      setWorkspaceChoice(toChoice(layers.workspaceDefault));
    }
  }, [layers.workspaceDefault, workspaceLock.isLocked]);

  const modeLabel = (mode: AudienceMode) =>
    mode === 'education' ? m.audienceModeEducation : m.audienceModeGeneral;

  const inherited = resolveInheritedMode({
    ...layers,
    workspaceDefault: fromChoice(workspaceChoice),
  });

  const inheritedLabel = useMemo(() => {
    const modeName = modeLabel(inherited.mode);
    if (inherited.source === 'workspaceDefault') {
      return formatMessage(
        m.settingsModeWorkspaceDefault,
        { mode: modeName },
        locale
      );
    }
    if (inherited.source === 'account') {
      return formatMessage(
        m.settingsModeAccountDefault,
        { mode: modeName },
        locale
      );
    }
    return formatMessage(
      m.settingsModeFallbackDefault,
      { mode: modeName },
      locale
    );
  }, [inherited.mode, inherited.source, m, locale]);

  const personalOptions = useMemo<readonly SelectOption<ChoiceValue>[]>(
    () => [
      { value: INHERIT_VALUE, label: inheritedLabel },
      {
        value: 'general',
        label: m.audienceModeGeneral,
        description: m.audienceModeGeneralDescription,
      },
      {
        value: 'education',
        label: m.audienceModeEducation,
        description: m.audienceModeEducationDescription,
      },
    ],
    [inheritedLabel, m]
  );

  const workspaceOptions = useMemo<readonly SelectOption<ChoiceValue>[]>(
    () => [
      { value: INHERIT_VALUE, label: m.settingsModeNotSet },
      { value: 'general', label: m.audienceModeGeneral },
      { value: 'education', label: m.audienceModeEducation },
    ],
    [m]
  );

  if (!workspaceBound) return null;

  const handlePersonalChange = (next: ChoiceValue) => {
    const previous = personalChoice;
    const version = ++personalWriteVersionRef.current;
    setPersonalChoice(next);
    setSaveError(null);
    personalLock.run(async () => {
      try {
        await onSavePersonalOverride({
          value: fromChoice(next),
          extraFields: layers.extraFields,
        });
      } catch {
        if (mountedRef.current && personalWriteVersionRef.current === version) {
          setPersonalChoice(previous);
          setSaveError(m.settingsModeSaveFailed);
        }
      }
    });
  };

  const handleWorkspaceChange = (next: ChoiceValue) => {
    if (!canManage || isPersonalWorkspace || !onSaveWorkspaceDefault) return;
    const previous = workspaceChoice;
    if (offline) {
      setWorkspaceChoice(previous);
      setSaveError(m.settingsModeSaveFailed);
      return;
    }
    const version = ++workspaceWriteVersionRef.current;
    setWorkspaceChoice(next);
    setSaveError(null);
    workspaceLock.run(async () => {
      try {
        await onSaveWorkspaceDefault({
          value: fromChoice(next),
          extraFields: layers.extraFields,
        });
      } catch {
        if (
          mountedRef.current &&
          workspaceWriteVersionRef.current === version
        ) {
          setWorkspaceChoice(previous);
          setSaveError(m.settingsModeSaveFailed);
        }
      }
    });
  };

  return (
    <Section
      title={m.settingsModeTitle}
      description={m.settingsModeDescription}
    >
      <View testID="audience-mode-section" style={{ gap: theme.space['3'] }}>
        {saveError ? (
          <Banner testID="audience-mode-error" title={saveError} tone="error" />
        ) : null}

        {personalSyncPending ? (
          <Badge
            testID="audience-mode-pending-badge"
            label={m.offlineEditQueued}
            tone="orange"
          />
        ) : null}

        <Select<ChoiceValue>
          key={`${scopeKey}:personal`}
          testID="audience-mode-personal-select"
          label={m.settingsModeMine}
          placeholder={inheritedLabel}
          closeLabel={m.commonClose}
          disabled={personalLock.isLocked}
          value={personalChoice}
          options={personalOptions}
          onChange={handlePersonalChange}
        />

        {canManage && !isPersonalWorkspace && onSaveWorkspaceDefault ? (
          <Select<ChoiceValue>
            key={`${scopeKey}:workspace`}
            testID="audience-mode-workspace-select"
            label={m.settingsModeWorkspaceDefaultTitle}
            helperText={m.settingsModeWorkspaceDefaultSubtitle}
            placeholder={m.settingsModeNotSet}
            closeLabel={m.commonClose}
            disabled={workspaceLock.isLocked}
            value={workspaceChoice}
            options={workspaceOptions}
            onChange={handleWorkspaceChange}
          />
        ) : null}
      </View>
    </Section>
  );
}
