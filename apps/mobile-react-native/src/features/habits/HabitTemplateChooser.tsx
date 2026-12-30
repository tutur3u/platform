import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Card,
  ScreenStateGate,
  Section,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  HABIT_TRACKER_TEMPLATES,
  habitColorToSorbetHue,
  habitIconToIonicon,
} from './habitTemplates';
import type { HabitTemplateDefinition } from './partsTypes';

export interface HabitTemplateChooserProps {
  selectedTemplateId: string;
  templates?: readonly HabitTemplateDefinition[];
  /** False where the screen around it already has the title. */
  titled?: boolean;
  onSelect?: (template: HabitTemplateDefinition) => void;
  locale?: Locale;
  disabled?: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  onRetry?: () => void;
  errorDescription?: string;
  testID?: string;
}

export function HabitTemplateChooser({
  selectedTemplateId,
  templates = HABIT_TRACKER_TEMPLATES,
  titled = true,
  onSelect,
  locale = 'en',
  disabled = false,
  status = 'ready',
  offline = false,
  errorBanner,
  onRetry,
  errorDescription,
  testID = 'habit-template-chooser',
}: HabitTemplateChooserProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isNoPermission = status === 'no-permission';
  const effectiveStatus: ScreenStatus =
    status === 'ready' && templates.length === 0 ? 'empty' : status;

  return (
    <View testID={testID}>
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={templates.length > 0}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.habitsEmptyTitle,
          errorTitle: m.habitsLoadError,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {!isNoPermission ? (
          <Section
            title={titled ? m.habitsTemplateLabel : undefined}
            grouped={false}
          >
            <View style={{ gap: theme.space['2'] }}>
              {templates.map((template) => {
                const selected = template.id === selectedTemplateId;
                const hueName = habitColorToSorbetHue(template.color);
                const hue = theme.hues[hueName];
                const iconName = habitIconToIonicon(template.icon);
                const interactive = !disabled && Boolean(onSelect);

                return (
                  <Card
                    key={template.id}
                    testID={`${testID}-item-${template.id}`}
                    disabled={!interactive}
                    onPress={
                      interactive ? () => onSelect?.(template) : undefined
                    }
                    accessibilityLabel={`${template.name}, ${template.description}`}
                    style={
                      selected
                        ? {
                            backgroundColor: hue.calm,
                            borderColor: hue.ink,
                          }
                        : undefined
                    }
                  >
                    <View style={[styles.row, { gap: theme.space['3'] }]}>
                      <View
                        style={[
                          styles.iconTile,
                          {
                            backgroundColor: hue.calm,
                            borderRadius: theme.radius.md,
                          },
                        ]}
                        accessible={false}
                      >
                        <Ionicons
                          name={iconName}
                          size={20}
                          color={hue.ink}
                          accessible={false}
                          importantForAccessibility="no"
                        />
                      </View>
                      <View style={styles.textBlock}>
                        <View
                          style={[styles.titleRow, { gap: theme.space['2'] }]}
                        >
                          <Text
                            variant="ui"
                            style={styles.flex}
                            numberOfLines={1}
                          >
                            {template.name}
                          </Text>
                          {selected ? (
                            <Ionicons
                              name="checkmark-circle"
                              size={18}
                              color={hue.ink}
                              testID={`${testID}-selected-${template.id}`}
                              accessible={false}
                              importantForAccessibility="no"
                            />
                          ) : null}
                        </View>
                        <Text variant="body-sm" tone="muted" numberOfLines={2}>
                          {template.description}
                        </Text>
                      </View>
                    </View>
                  </Card>
                );
              })}
            </View>
          </Section>
        ) : null}
      </ScreenStateGate>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  iconTile: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textBlock: {
    flex: 1,
    gap: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flex: {
    flex: 1,
  },
});
