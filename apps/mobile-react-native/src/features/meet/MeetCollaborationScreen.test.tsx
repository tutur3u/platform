import React from 'react';
import { Text as RNText } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import {
  MeetCollaborationScreen,
  type MeetCollaborationRenderParams,
} from './MeetCollaborationScreen';
import type { MeetCallAdmission } from './callTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

describe('MeetCollaborationScreen', () => {
  it.each<{
    label: string;
    admission: MeetCallAdmission;
    status: 'ready' | 'no-permission';
    expectedKey:
      | 'meetWaitingForHost'
      | 'meetAccessDenied'
      | 'meetRemovedFromCall'
      | 'meetCallEnded';
  }>([
    {
      label: 'waiting',
      admission: 'waiting',
      status: 'ready',
      expectedKey: 'meetWaitingForHost',
    },
    {
      label: 'declined',
      admission: 'declined',
      status: 'ready',
      expectedKey: 'meetAccessDenied',
    },
    {
      label: 'removed',
      admission: 'removed',
      status: 'ready',
      expectedKey: 'meetRemovedFromCall',
    },
    {
      label: 'ended',
      admission: 'ended',
      status: 'ready',
      expectedKey: 'meetCallEnded',
    },
    {
      label: 'no-permission',
      admission: 'admitted',
      status: 'no-permission',
      expectedKey: 'meetAccessDenied',
    },
  ])(
    'shows only Collaborate title and one matching sentence with no editor when $label',
    async ({ admission, status, expectedKey }) => {
      const en = getMessages('en');
      const renderCollaborationView = jest.fn(() => (
        <RNText testID="collab-webview">editor</RNText>
      ));

      const screen = await renderWithTheme(
        <MeetCollaborationScreen
          scopeKey="u1:ws1:m1"
          admission={admission}
          status={status}
          editorBaseUrl="https://meet.example.test"
          meetingId="secret-meeting-id"
          nonce="secret-nonce-value"
          renderCollaborationView={renderCollaborationView}
        />
      );

      expect(screen.getByText(en.meetCollaboration)).toBeTruthy();
      expect(screen.getByText(en[expectedKey])).toBeTruthy();
      expect(renderCollaborationView).not.toHaveBeenCalled();

      const serialized = JSON.stringify(screen.toJSON());
      expect(serialized).not.toContain('secret-meeting-id');
      expect(serialized).not.toContain('secret-nonce-value');
      expect(serialized).not.toContain('meet.example.test');
    }
  );

  it('rejects non-HTTPS editor URLs, enforces bridge policy, and resets load error on scopeKey change', async () => {
    const en = getMessages('en');
    let capturedParams: MeetCollaborationRenderParams | null = null;
    const onRetry = jest.fn();

    const screen = await renderWithTheme(
      <MeetCollaborationScreen
        scopeKey="u1:ws1:m1"
        admission="admitted"
        status="ready"
        editorBaseUrl="http://insecure.example.test"
        meetingId="room-1"
        nonce="nonce-123"
        onRetry={onRetry}
        renderCollaborationView={(params) => {
          capturedParams = params;
          return <RNText testID="collab-webview">editor</RNText>;
        }}
      />
    );

    expect(screen.getByTestId('meet-collaboration-unavailable')).toBeTruthy();
    expect(capturedParams).toBeNull();

    // Switch to valid HTTPS base URL.
    await screen.rerender(
      <ThemeProvider>
        <MeetCollaborationScreen
          scopeKey="u1:ws1:m1"
          admission="admitted"
          status="ready"
          editorBaseUrl="https://meet.example.test"
          meetingId="room-1"
          nonce="nonce-123"
          canManage
          onRetry={onRetry}
          renderCollaborationView={(params) => {
            capturedParams = params;
            return <RNText testID="collab-webview">editor</RNText>;
          }}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('collab-webview')).toBeTruthy();
    expect(capturedParams).not.toBeNull();
    expect(capturedParams!.editorUrl).toBe(
      'https://meet.example.test/en/native-collaboration?meetingId=room-1#nonce-123'
    );
    expect(
      capturedParams!.allowsNavigation(capturedParams!.editorUrl, true)
    ).toBe(true);
    expect(
      capturedParams!.allowsNavigation('https://evil.example.test/x', true)
    ).toBe(false);
    expect(
      capturedParams!.authorizeBridge(
        { nonce: 'nonce-123', action: 'document' },
        capturedParams!.editorUrl
      ).ok
    ).toBe(true);
    expect(
      capturedParams!.authorizeBridge(
        { nonce: 'wrong-nonce', action: 'document' },
        capturedParams!.editorUrl
      ).ok
    ).toBe(false);

    // Load error triggers unavailable state with Retry; changing scopeKey resets it.
    await act(async () => {
      capturedParams!.onLoadError();
    });
    expect(screen.getByTestId('meet-collaboration-unavailable')).toBeTruthy();
    await fireEvent.press(
      within(screen.getByTestId('meet-collaboration-unavailable')).getByText(
        en.commonRetry
      )
    );
    expect(onRetry).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider>
        <MeetCollaborationScreen
          scopeKey="u1:ws1:m2"
          admission="admitted"
          status="ready"
          editorBaseUrl="https://meet.example.test"
          meetingId="room-2"
          nonce="nonce-456"
          renderCollaborationView={() => (
            <RNText testID="collab-webview">editor-2</RNText>
          )}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('editor-2')).toBeTruthy();
  });
});
