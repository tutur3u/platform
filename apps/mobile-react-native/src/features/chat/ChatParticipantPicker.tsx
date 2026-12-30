import React from 'react';
import { StyleSheet, View } from 'react-native';
import {
  Avatar,
  Banner,
  Checkbox,
  SearchField,
  SkeletonRows,
  Text,
  useTheme,
} from '../../ui';
import { resolveChatPersonName, type ChatDirectoryPerson } from './findTypes';

export interface ChatParticipantPickerProps {
  query: string;
  onQueryChange: (query: string) => void;
  visiblePeople: readonly ChatDirectoryPerson[];
  hiddenSelectedPeople: readonly ChatDirectoryPerson[];
  selectedIdSet: ReadonlySet<string>;
  loading: boolean;
  error: string | null;
  disabled: boolean;
  onRetrySearch: () => void;
  onTogglePerson: (person: ChatDirectoryPerson) => void;
  labels: {
    selectParticipants: string;
    clearSearch: string;
    loading: string;
    noDirectoryResults: string;
    unknownSender: string;
    retry: string;
  };
}

export function ChatParticipantPicker({
  query,
  onQueryChange,
  visiblePeople,
  hiddenSelectedPeople,
  selectedIdSet,
  loading,
  error,
  disabled,
  onRetrySearch,
  onTogglePerson,
  labels,
}: ChatParticipantPickerProps) {
  const theme = useTheme();

  const renderPersonRow = (person: ChatDirectoryPerson) => {
    const name = resolveChatPersonName(
      person.displayName,
      labels.unknownSender
    );
    const checked = selectedIdSet.has(person.id);
    return (
      <View
        key={person.id}
        style={[
          styles.personRow,
          {
            borderBottomColor: theme.colors.border,
            paddingVertical: theme.space['1.5'],
            gap: theme.space['2'],
          },
        ]}
      >
        <Avatar name={name} uri={person.avatarUrl} size={36} />
        <View style={styles.flex}>
          <Checkbox
            testID={`chat-create-person-${person.id}`}
            checked={checked}
            disabled={disabled}
            label={person.handle ? `${name} (${person.handle})` : name}
            accessibilityLabel={name}
            onChange={() => onTogglePerson(person)}
          />
        </View>
      </View>
    );
  };

  return (
    <View style={{ gap: theme.space['3'] }}>
      <View style={{ gap: theme.space['1.5'] }}>
        <Text variant="ui-sm" tone="default">
          {labels.selectParticipants}
        </Text>
        <SearchField
          testID="chat-create-participant-search"
          value={query}
          onChangeText={onQueryChange}
          placeholder={labels.selectParticipants}
          clearLabel={labels.clearSearch}
        />
      </View>

      {error ? (
        <Banner
          testID="chat-create-directory-error"
          tone="error"
          title={error}
          actionLabel={labels.retry}
          onAction={onRetrySearch}
        />
      ) : null}

      {hiddenSelectedPeople.length > 0 ? (
        <View testID="chat-create-selected-people">
          {hiddenSelectedPeople.map(renderPersonRow)}
        </View>
      ) : null}

      {loading ? (
        <SkeletonRows count={3} loadingLabel={labels.loading} />
      ) : visiblePeople.length === 0 ? (
        <Text
          variant="body-sm"
          tone="muted"
          testID="chat-create-no-directory-results"
        >
          {labels.noDirectoryResults}
        </Text>
      ) : (
        <View testID="chat-create-directory-list">
          {visiblePeople.map(renderPersonRow)}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
