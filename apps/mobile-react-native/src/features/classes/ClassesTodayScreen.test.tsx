import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ClassesTodayCard, ClassesTodayScreen } from './ClassesTodayScreen';
import { formatSessionHm, type ClassSession } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const NOW = new Date(2026, 11, 25, 10, 0);
const SESSION: ClassSession = {
  id: 's-1',
  groupId: 'g-1',
  groupName: 'English 101',
  title: 'Speaking',
  startsAt: new Date(2026, 11, 25, 9, 30),
  endsAt: new Date(2026, 11, 25, 11, 0),
};

describe('ClassesTodayCard and ClassesTodayScreen', () => {
  it('renders nothing on ClassesTodayCard when access is denied and generic permission message on ClassesTodayScreen', async () => {
    const { toJSON } = await wrap(
      <ClassesTodayCard
        status="no-permission"
        sessions={[SESSION]}
        now={NOW}
        scope="mine"
        scopeSupported
      />
    );
    expect(toJSON()).toBeNull();

    const { getByText, queryByText } = await wrap(
      <ClassesTodayScreen
        scopeKey="u-1:ws-1"
        status="no-permission"
        locale="vi"
        sessions={[]}
        now={NOW}
        scope="mine"
        scopeSupported
      />
    );
    expect(getByText('Không có quyền truy cập')).toBeTruthy();
    expect(queryByText(/project management/i)).toBeNull();
  });

  it('shows offline state when ClassesTodayCard has status=error and offline=true, and retries on cold error', async () => {
    const onRetry = jest.fn();
    const { getByTestId } = await wrap(
      <ClassesTodayCard
        status="error"
        offline
        sessions={[]}
        now={NOW}
        scope="mine"
        scopeSupported
        onRetry={onRetry}
      />
    );
    expect(getByTestId('classes-offline-error')).toBeTruthy();

    const { getByTestId: getErrorId, getByText } = await wrap(
      <ClassesTodayCard
        status="error"
        offline={false}
        sessions={[]}
        now={NOW}
        scope="mine"
        scopeSupported
        onRetry={onRetry}
      />
    );
    expect(getErrorId('classes-cold-error')).toBeTruthy();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('preserves staleError banner on empty snapshot in scrollable ClassesTodayScreen and renders tabular times', async () => {
    const { getByTestId } = await wrap(
      <ClassesTodayScreen
        scopeKey="u-1:ws-1"
        status="empty"
        staleError
        sessions={[]}
        now={NOW}
        scope="mine"
        scopeSupported
      />
    );
    expect(getByTestId('classes-today-scroll')).toBeTruthy();
    expect(getByTestId('classes-empty')).toBeTruthy();
    expect(getByTestId('classes-stale-banner')).toBeTruthy();

    const { getByTestId: getRowId } = await wrap(
      <ClassesTodayScreen
        scopeKey="u-1:ws-1"
        status="ready"
        locale="vi"
        sessions={[SESSION]}
        now={NOW}
        scope="mine"
        scopeSupported
      />
    );
    expect(formatSessionHm(SESSION.startsAt, 'vi')).toBe('09:30');
    expect(getRowId('class-session-start-s-1').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fontVariant: ['tabular-nums'] }),
      ])
    );
  });

  it('renders loading skeleton in ClassesTodayCard', async () => {
    const { getByLabelText } = await wrap(
      <ClassesTodayCard
        status="loading"
        sessions={[]}
        now={NOW}
        scope="mine"
        scopeSupported
      />
    );
    expect(getByLabelText('Loading')).toBeTruthy();
  });

  it('remounts the scroll container and resets state when scopeKey changes', async () => {
    const otherSession: ClassSession = {
      id: 's-2',
      groupId: 'g-2',
      groupName: 'Physics 201',
      title: 'Optics',
      startsAt: new Date(2026, 11, 25, 13, 0),
      endsAt: new Date(2026, 11, 25, 14, 0),
    };

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <ClassesTodayScreen
        scopeKey="u-1:ws-1"
        status="ready"
        staleError
        sessions={[SESSION]}
        now={NOW}
        scope="mine"
        scopeSupported
      />
    );

    const firstScroll = getByTestId('classes-today-scroll');
    expect(getByTestId('class-session-s-1')).toBeTruthy();
    expect(getByTestId('classes-stale-banner')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ClassesTodayScreen
          scopeKey="u-2:ws-2"
          status="ready"
          staleError={false}
          sessions={[otherSession]}
          now={NOW}
          scope="all"
          scopeSupported={false}
        />
      </ThemeProvider>
    );

    const secondScroll = getByTestId('classes-today-scroll');
    expect(secondScroll).not.toBe(firstScroll);
    expect(queryByTestId('class-session-s-1')).toBeNull();
    expect(queryByTestId('classes-stale-banner')).toBeNull();
    expect(getByTestId('class-session-s-2')).toBeTruthy();
  });
});
