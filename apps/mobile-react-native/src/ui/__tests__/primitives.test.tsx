import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  Avatar,
  Dialog,
  initialsFrom,
  ListRow,
  matchesSearchQuery,
  normalizeSearchText,
  PictureHosts,
  ScreenStateGate,
  Sheet,
  Switch,
  Text,
  ThemeProvider,
  useHydratedDraft,
} from '../index';

async function wrap(node: React.ReactElement) {
  return await render(<ThemeProvider reducedMotion>{node}</ThemeProvider>);
}

describe('Avatar', () => {
  test('falls back to initials when remote image fails to load and resets on uri change', async () => {
    const { rerender } = await wrap(
      <PictureHosts value={['example.test']}>
        <Avatar
          testID="test-avatar"
          name="Tuturuuu Mobile Engineering"
          uri="https://example.test/broken.png"
          style={{ marginRight: 8 }}
          imageStyle={{ opacity: 0.9 }}
        />
      </PictureHosts>
    );

    const img = screen.getByTestId('test-avatar-image');
    await fireEvent(img, 'error');
    expect(screen.getByText('TM')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <PictureHosts value={['example.test']}>
          <Avatar
            testID="test-avatar"
            name="Tuturuuu Mobile Engineering"
            uri="https://example.test/fixed.png"
          />
        </PictureHosts>
      </ThemeProvider>
    );
    expect(screen.getByTestId('test-avatar-image')).toBeOnTheScreen();
  });

  test.each([
    ['https://pictures.test/a.png', true],
    [' HTTPS://Pictures.test/a.png?v=1 ', true],
    ['http://pictures.test/a.png', false],
    ['https://other.test/a.png', false],
    ['https://a.pictures.test/a.png', false],
    ['https://pictures.test.other.test/a.png', false],
    ['https://pictures.test@other.test/a.png', false],
    ['https://other.test\\@pictures.test/a.png', false],
    ['https://pictures.test:8443/a.png', false],
    ['//pictures.test/a.png', false],
    ['file:///a.png', false],
    ['data:image/png;base64,AAAA', false],
    ['', false],
  ])(
    'shows initials instead of a picture from elsewhere: %s',
    async (uri, shown) => {
      await wrap(
        <PictureHosts value={['pictures.test']}>
          <Avatar testID="picture" name="Mai Anh" uri={uri} />
        </PictureHosts>
      );
      expect(screen.queryAllByTestId('picture-image')).toHaveLength(
        shown ? 1 : 0
      );
      expect(screen.queryAllByText('MA')).toHaveLength(shown ? 0 : 1);
    }
  );

  test('loads no picture without a host', async () => {
    await wrap(
      <Avatar testID="picture" name="Mai Anh" uri="https://a.test/a.png" />
    );
    expect(screen.queryByTestId('picture-image')).toBeNull();
    expect(screen.getByText('MA')).toBeOnTheScreen();
  });

  test('picks first two words and preserves combining marks and astral code points', () => {
    expect(initialsFrom('Tuturuuu Mobile Engineering')).toBe('TM');
    expect(initialsFrom('E\u0302\u0301ch Xanh')).toBe('\u1EBEX');
    const astral = '\uD835\uDC00lpha Beta';
    const result = initialsFrom(astral);
    expect(result.startsWith('\uD835\uDC00')).toBe(true);
    expect(result.endsWith('B')).toBe(true);
  });
});

describe('ListRow accessibility', () => {
  test('does not collapse trailing interactive controls inside an accessible outer wrapper', async () => {
    await wrap(
      <ListRow
        testID="row-with-switch"
        title="Notifications"
        trailing={
          <Switch
            testID="row-switch"
            value={false}
            accessibilityLabel="Notifications toggle"
            onValueChange={jest.fn()}
          />
        }
      />
    );

    const outer = screen.getByTestId('row-with-switch');
    expect(outer.props.accessible).not.toBe(true);
    expect(screen.getByTestId('row-switch')).toBeOnTheScreen();
  });
});

describe('Dialog & Sheet submit lock dismissal', () => {
  test('Dialog ignores Cancel and scrim press while confirmLoading is true', async () => {
    const onCancel = jest.fn();
    await wrap(
      <Dialog
        testID="confirm-dialog"
        visible
        title="Delete item?"
        confirmLabel="Delete"
        cancelLabel="Cancel"
        confirmLoading
        onConfirm={jest.fn()}
        onCancel={onCancel}
      />
    );

    await fireEvent.press(screen.getByText('Cancel'));
    expect(onCancel).not.toHaveBeenCalled();
  });

  test('a Dialog button keeps its width while it loads', async () => {
    await wrap(
      <Dialog
        visible
        confirmLoading
        title="Sign out?"
        confirmLabel="Sign out"
        cancelLabel="Cancel"
        onConfirm={jest.fn()}
        onCancel={jest.fn()}
      />
    );
    // The label still takes its room, and the spinner takes none.
    expect(screen.getByText('Sign out')).toHaveStyle({ opacity: 0 });
    expect(screen.getByTestId('button-spinner')).toHaveStyle({
      position: 'absolute',
    });
    expect(screen.getByLabelText('Sign out')).toBeBusy();
  });

  test('Sheet blocks close button while dismissDisabled is true', async () => {
    const onClose = jest.fn();
    await wrap(
      <Sheet
        testID="locked-sheet"
        visible
        dismissDisabled
        title="Log entry"
        closeLabel="Close"
        onClose={onClose}
      >
        <Text>Body</Text>
      </Sheet>
    );

    const closeControls = screen.getAllByLabelText('Close');
    for (const control of closeControls) {
      await fireEvent.press(control);
    }
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ScreenStateGate offline saved content', () => {
  test('keeps saved content visible beneath offline banner even when refresh status is error', async () => {
    await wrap(
      <ScreenStateGate
        status="error"
        offline
        hasSavedContent
        labels={{
          loading: 'Loading',
          emptyTitle: 'Empty',
          errorTitle: 'Error',
          retryLabel: 'Retry',
          offlineTitle: 'You are offline',
          offlineDescription: 'Connect to refresh.',
          noPermissionTitle: 'No permission',
          noPermissionDescription: 'Blocked',
        }}
      >
        <Text>Cached Content</Text>
      </ScreenStateGate>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Cached Content')).toBeOnTheScreen();
  });
});

describe('useHydratedDraft', () => {
  function DraftHarness({
    ready,
    identity,
    name,
  }: {
    ready: boolean;
    identity: string;
    name: string;
  }) {
    const { values, updateField } = useHydratedDraft({
      source: { name },
      ready,
      identity,
    });
    return (
      <>
        <Text testID="draft-val">{values.name}</Text>
        <Text testID="draft-edit" onPress={() => updateField('name', 'Typed')}>
          Edit
        </Text>
      </>
    );
  }

  test('hydrates once when ready arrives and ignores refreshes for the same identity', async () => {
    const { rerender } = await wrap(
      <DraftHarness ready={false} identity="e-1" name="" />
    );
    expect(screen.getByTestId('draft-val').props.children).toBe('');

    await rerender(
      <ThemeProvider reducedMotion>
        <DraftHarness ready identity="e-1" name="Loaded" />
      </ThemeProvider>
    );
    expect(screen.getByTestId('draft-val').props.children).toBe('Loaded');

    await fireEvent.press(screen.getByTestId('draft-edit'));
    expect(screen.getByTestId('draft-val').props.children).toBe('Typed');

    await rerender(
      <ThemeProvider reducedMotion>
        <DraftHarness ready identity="e-1" name="Refreshed" />
      </ThemeProvider>
    );
    expect(screen.getByTestId('draft-val').props.children).toBe('Typed');

    await rerender(
      <ThemeProvider reducedMotion>
        <DraftHarness ready identity="e-2" name="Second Entity" />
      </ThemeProvider>
    );
    expect(screen.getByTestId('draft-val').props.children).toBe(
      'Second Entity'
    );
  });
});

describe('searchText', () => {
  test('folds Vietnamese diacritics and đ/Đ', () => {
    expect(normalizeSearchText('Ví tiền')).toBe('vi tien');
    expect(normalizeSearchText('Đội ngũ Cá nhân')).toBe('doi ngu ca nhan');
    expect(matchesSearchQuery('Đồng hồ', 'dong ho')).toBe(true);
    expect(matchesSearchQuery(['Ngôn ngữ'], 'ngon ngu')).toBe(true);
    expect(matchesSearchQuery(['Đóng gói'], 'dong goi')).toBe(true);
  });
});
