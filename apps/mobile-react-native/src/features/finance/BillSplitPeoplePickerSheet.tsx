import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  EmptyState,
  ListRow,
  SearchField,
  Section,
  Sheet,
  SkeletonRows,
  useTheme,
} from '../../ui';
import { resolveErrorMessage } from './financeHelpers';
import type { BillSplitDirectoryPerson } from './splitTypes';

export interface BillSplitPeoplePickerSheetProps {
  /** Required feature flag; when false nothing renders. */
  enabled: boolean;
  /** Account + workspace scope key; resets search state on change. */
  scopeKey: string;
  visible: boolean;
  locale?: Locale;
  excludeKeys: ReadonlySet<string>;
  onSearchPeople?: (
    query: string
  ) => Promise<readonly BillSplitDirectoryPerson[]>;
  describeError?: (error: unknown) => string | null | undefined;
  onSelect: (person: BillSplitDirectoryPerson) => void;
  onClose: () => void;
}

export function BillSplitPeoplePickerSheet({
  enabled,
  scopeKey,
  visible,
  locale = 'en',
  excludeKeys,
  onSearchPeople,
  describeError,
  onSelect,
  onClose,
}: BillSplitPeoplePickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<readonly BillSplitDirectoryPerson[]>(
    []
  );
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const requestSeqRef = useRef(0);

  useEffect(() => {
    requestSeqRef.current += 1;
    setQuery('');
    setResults([]);
    setLoading(false);
    setErrorText(null);
  }, [scopeKey, visible, enabled]);

  useEffect(() => {
    if (!enabled || !visible) return;
    const trimmed = query.trim();
    if (trimmed.length < 2 || !onSearchPeople) {
      requestSeqRef.current += 1;
      setResults([]);
      setLoading(false);
      setErrorText(null);
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    setErrorText(null);

    Promise.resolve(onSearchPeople(trimmed))
      .then((rows) => {
        if (requestSeqRef.current !== seq) return;
        const filtered = rows.filter(
          (row) => !excludeKeys.has(`${row.kind}:${row.id}`)
        );
        setResults(filtered);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (requestSeqRef.current !== seq) return;
        setResults([]);
        setLoading(false);
        setErrorText(
          resolveErrorMessage(err, describeError, m.commonSomethingWentWrong)
        );
      });
  }, [
    enabled,
    visible,
    query,
    retryToken,
    onSearchPeople,
    excludeKeys,
    describeError,
    m.commonSomethingWentWrong,
  ]);

  if (!enabled) return null;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.financeBillSplitAddPerson}
      closeLabel={m.commonClose}
      testID="bill-split-people-picker-sheet"
    >
      <View style={[styles.body, { gap: theme.space['3'] }]}>
        <SearchField
          testID="bill-split-people-search"
          value={query}
          onChangeText={setQuery}
          placeholder={m.commonSearch}
          clearLabel={m.commonClearSearch}
        />

        {errorText ? (
          <Banner
            testID="bill-split-people-error"
            tone="error"
            title={errorText}
            actionLabel={m.commonRetry}
            onAction={() => setRetryToken((t) => t + 1)}
          />
        ) : null}

        {loading ? (
          <SkeletonRows count={3} loadingLabel={m.commonLoading} />
        ) : results.length === 0 ? (
          <EmptyState
            testID="bill-split-people-empty"
            icon="people-outline"
            title={m.financeBillSplitPeopleEmpty}
          />
        ) : (
          <Section>
            {results.map((person, index) => (
              <ListRow
                key={`${person.kind}:${person.id}`}
                testID={`bill-split-directory-person-${person.id}`}
                title={person.displayName || m.financeBillSplitUnnamed}
                leadingIcon="person-outline"
                divider={index < results.length - 1}
                onPress={() => onSelect(person)}
              />
            ))}
          </Section>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    width: '100%',
  },
});
