import React, { useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  ListRow,
  SearchField,
  Text,
  TextField,
  useTheme,
} from '../../ui';
import type { ScreenEntry } from '../screenEntry';
import {
  fictionalTasks,
  type Account,
  type Item,
  type ReadTasks,
  type Workspace,
} from './fictional';

type ViewState =
  | { page: 'start'; expired?: boolean; pending?: boolean }
  | { page: 'code' | 'factor' | 'blocked'; account: Account }
  | { page: 'choose'; account: Account }
  | { page: 'loading'; account: Account; workspace: Workspace }
  | {
      page: 'list';
      account: Account;
      workspace: Workspace;
      items: Item[];
      detail?: Item;
    };

export function SessionPreview({
  locale,
  read,
}: {
  locale: Locale;
  read?: ReadTasks;
}) {
  const m = getMessages(locale);
  const theme = useTheme();
  const [state, setState] = useState<ViewState>({ page: 'start' });
  const [offline, setOffline] = useState(false);
  const [denied, setDenied] = useState<readonly Workspace[]>([]);
  const [input, setInput] = useState('');
  const [wrong, setWrong] = useState(false);
  const epoch = useRef(0);
  function enter(next: ViewState) {
    epoch.current++;
    if (next.page === 'start') setDenied([]);
    setInput('');
    setWrong(false);
    setState(next);
  }
  function exit() {
    enter({ page: 'start', pending: offline });
  }
  async function choose(account: Account, workspace: Workspace) {
    enter({ page: 'loading', account, workspace });
    const request = epoch.current;
    try {
      const result = await (read ?? fictionalTasks(m))({ account, workspace });
      if (request !== epoch.current) return;
      if ('error' in result) {
        if (result.error === 'MEMBERSHIP_DENIED') {
          setDenied((previous) => [...previous, workspace]);
          enter({ page: 'choose', account });
        } else enter({ page: 'start', expired: true });
        return;
      }
      if (
        result.scope.account !== account ||
        result.scope.workspace !== workspace ||
        (workspace === 'team' &&
          result.items.some((item) => item.workspace !== 'team'))
      ) {
        enter({ page: 'start', expired: true });
        return;
      }
      enter({
        page: 'list',
        account,
        workspace,
        items: result.items.filter((item) => !denied.includes(item.workspace)),
      });
    } catch {
      if (request !== epoch.current) return;
      setOffline(true);
      enter({ page: 'choose', account });
    }
  }
  const labels = {
    a: m.previewSessionOne,
    b: m.previewSessionTwo,
    factor: m.previewSessionMfa,
    unsupported: m.previewSessionUnsupported,
  };
  const spaces = {
    team: m.previewSessionTeam,
    personal: m.previewSessionPersonal,
  };
  function content() {
    if (offline) return <Text>{m.previewSessionUnavailable}</Text>;
    switch (state.page) {
      case 'start':
        return (
          <>
            {state.expired && <Text>{m.previewSessionExpired}</Text>}
            <Text>{m.previewSessionChoose}</Text>
            {(['a', 'b', 'factor', 'unsupported'] as const).map((account) => (
              <ListRow
                key={account}
                title={labels[account]}
                onPress={() => enter({ page: 'code', account })}
              />
            ))}
          </>
        );
      case 'blocked':
        return <Text>{m.previewSessionBlockedMethod}</Text>;
      case 'code':
      case 'factor': {
        const second = state.page === 'factor';
        const code = second ? '654321' : '123456';
        const verify = () => {
          if (input !== code) {
            setWrong(true);
            return;
          }
          const account = state.account;
          if (account === 'unsupported') enter({ page: 'blocked', account });
          else if (account === 'factor' && !second)
            enter({ page: 'factor', account });
          else enter({ page: 'choose', account });
        };
        return (
          <>
            <TextField
              testID="sample-code"
              keyboardType="number-pad"
              maxLength={6}
              label={second ? m.previewSessionFactor : m.previewSessionCode}
              placeholder={code}
              helperText={m.previewSessionCode + ' · ' + code}
              value={input}
              onChangeText={setInput}
              errorText={wrong ? m.previewSessionWrong : undefined}
            />
            <Button label={m.previewSessionVerify} onPress={verify} />
          </>
        );
      }
      case 'choose':
        return (
          <>
            <Text>{m.previewSessionWorkspaces}</Text>
            {denied.length > 0 && <Text>{m.previewSessionDenied}</Text>}
            {(['personal', 'team'] as const)
              .filter((w) => !denied.includes(w))
              .map((w) => (
                <ListRow
                  key={w}
                  title={spaces[w]}
                  onPress={() => void choose(state.account, w)}
                />
              ))}
          </>
        );
      case 'loading':
        return <Text>{m.previewSessionLoading}</Text>;
      case 'list': {
        const rows = state.items.filter((t) =>
          t.title
            .toLocaleLowerCase(locale)
            .includes(input.trim().toLocaleLowerCase(locale))
        );
        return (
          <>
            <Text>
              {m.previewSessionTasks} · {spaces[state.workspace]}
            </Text>
            {state.detail ? (
              <>
                <Text>{state.detail.title}</Text>
                <Text>
                  {spaces[state.detail.workspace]} · {state.detail.when}
                </Text>
                <Text>{m.previewSessionDetail}</Text>
                <Button
                  label={m.previewSessionBack}
                  onPress={() => setState({ ...state, detail: undefined })}
                />
              </>
            ) : (
              <>
                <SearchField
                  value={input}
                  onChangeText={setInput}
                  placeholder={m.previewSessionSearch}
                  clearLabel={m.previewSessionClear}
                />
                {rows.length === 0 && <Text>{m.previewSessionNone}</Text>}
                {rows.map((item) => (
                  <ListRow
                    key={item.workspace + item.title}
                    title={item.title}
                    subtitle={item.when}
                    onPress={() => setState({ ...state, detail: item })}
                  />
                ))}
              </>
            )}
          </>
        );
      }
    }
  }
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        padding: theme.mobile.gutter,
        gap: theme.space['3'],
      }}
    >
      <Text>{m.previewSessionDemo}</Text>
      {state.page === 'start' && state.pending && (
        <Text>{m.previewSessionPending}</Text>
      )}
      {!offline && state.page !== 'start' && (
        <Text>{labels[state.account]}</Text>
      )}
      {content()}
      {!offline && (state.page === 'loading' || state.page === 'list') && (
        <Button
          label={m.previewSessionChange}
          onPress={() => enter({ page: 'choose', account: state.account })}
        />
      )}
      {state.page !== 'start' && (
        <Button variant="outline" label={m.previewSessionExit} onPress={exit} />
      )}
      <Button
        variant="ghost"
        label={offline ? m.previewSessionOnline : m.previewSessionOffline}
        onPress={() => {
          setOffline(!offline);
          if (state.page === 'list' || state.page === 'loading')
            enter({ page: 'choose', account: state.account });
          else if (state.page !== 'choose' && state.page !== 'start')
            enter({ page: 'start' });
        }}
      />
      {(state.page === 'list' || state.page === 'choose') && (
        <Button
          variant="ghost"
          label={m.previewSessionExpire}
          onPress={() => enter({ page: 'start', expired: true })}
        />
      )}
    </ScrollView>
  );
}
export function buildSessionPreview(locale: Locale): ScreenEntry[] {
  return [
    {
      name: getMessages(locale).previewSessionTitle,
      element: <SessionPreview locale={locale} />,
    },
  ];
}
