import React, { useMemo } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Select,
  Sheet,
  Text,
  TextArea,
  useTheme,
  type SelectOption,
} from '../../ui';
import type { MiraReportReason } from './types';

export interface AssistantReportSheetProps {
  visible: boolean;
  locale: Locale;
  reason: MiraReportReason | null;
  details: string;
  submitting: boolean;
  offline?: boolean;
  error?: string | null;
  onChangeReason: (reason: MiraReportReason) => void;
  onChangeDetails: (details: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

export function AssistantReportSheet({
  visible,
  locale,
  reason,
  details,
  submitting,
  offline = false,
  error = null,
  onChangeReason,
  onChangeDetails,
  onSubmit,
  onClose,
}: AssistantReportSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const reasonOptions = useMemo<readonly SelectOption<MiraReportReason>[]>(
    () => [
      { value: 'inaccurate', label: m.miraReportReasonInaccurate },
      { value: 'harmful', label: m.miraReportReasonHarmful },
      { value: 'hate', label: m.miraReportReasonHate },
      { value: 'sexual', label: m.miraReportReasonSexual },
      { value: 'other', label: m.miraReportReasonOther },
    ],
    [m]
  );

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      dismissDisabled={submitting}
      title={m.miraReportTitle}
      closeLabel={m.commonClose}
      testID="assistant-report-sheet"
    >
      <View style={{ gap: theme.space['3'] }}>
        <Text variant="small" tone="muted">
          {m.miraReportDescription}
        </Text>
        {error ? (
          <Banner testID="assistant-report-error" title={error} tone="error" />
        ) : null}
        <Select<MiraReportReason>
          testID="assistant-report-reason-select"
          label={m.miraReportTitle}
          placeholder={m.assistantReportSelectReasonPlaceholder}
          closeLabel={m.commonClose}
          disabled={submitting}
          value={reason}
          options={reasonOptions}
          onChange={onChangeReason}
        />
        <TextArea
          testID="assistant-report-details-input"
          label={m.miraReportDetailsLabel}
          placeholder={m.miraReportDetailsPlaceholder}
          maxLength={1000}
          editable={!submitting}
          value={details}
          onChangeText={onChangeDetails}
        />
        <Button
          testID="assistant-report-submit"
          label={m.miraReportSend}
          variant="primary"
          loading={submitting}
          disabled={submitting || offline || reason === null}
          onPress={onSubmit}
          fullWidth
        />
      </View>
    </Sheet>
  );
}
