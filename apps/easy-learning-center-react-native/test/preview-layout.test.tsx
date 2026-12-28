import { fireEvent, render, screen } from '@testing-library/react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createPreview } from '../src/internal/preview';
import { App } from '../src/ui/app';
import { themes } from '../src/ui/theme';
import { FakeAuth, invoiceId, parent, renderApp, reportId } from './fakes';

let mockScheme = 'light';
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: () => mockScheme,
}));

const demoId = 'EASY_OFFLINE_FAMILY_V1';
const press = async (id: string) =>
  fireEvent.press(await screen.findByTestId(id));

for (const scheme of ['light', 'dark'] as const) {
  for (const { width, top, bottom } of [
    { width: 320, top: 20, bottom: 0 },
    { width: 393, top: 59, bottom: 34 },
  ]) {
    test.each([true, false])(
      `${scheme} ${width}pt reserves one top inset across tabs and pages (demo %s)`,
      async (demo) => {
        mockScheme = scheme;
        jest
          .mocked(useSafeAreaInsets)
          .mockReturnValue({ top, bottom, left: 0, right: 0 });
        if (demo) {
          await render(<App deviceLanguage="en" services={createPreview()} />);
          expect(await screen.findByTestId(demoId)).toHaveStyle({
            flex: 1,
            backgroundColor:
              scheme === 'dark'
                ? themes.dark.colors.background
                : themes.light.colors.hero,
          });
          await fireEvent.press(
            await screen.findByText('Explore sample family')
          );
        } else {
          await renderApp({ auth: new FakeAuth(parent) });
        }

        const checkHeader = () => {
          expect(screen.getByTestId('appbar-header-root-layer')).toHaveStyle({
            paddingTop: top,
          });
          expect(screen.queryByTestId(demoId)).toBeNull();
          expect(screen.queryByTestId('demoNotice')).toBeNull();
          expect(screen.getByLabelText('Settings')).toBeOnTheScreen();
        };
        await screen.findByTestId(`report-${reportId}`);
        await fireEvent(
          await screen.findByTestId('bottom-navigation-bar-content'),
          'layout',
          {
            nativeEvent: { layout: { width, height: 80 } },
          }
        );
        checkHeader();
        await press(`report-${reportId}`);
        await screen.findByTestId('closePage');
        checkHeader();
        await press('closePage');
        await press('tab-grades');
        checkHeader();
        await press('tab-invoices');
        checkHeader();
        await press(`invoice-${invoiceId}`);
        await screen.findByTestId('closePage');
        checkHeader();
        await press('closePage');
        await press('tab-notifications');
        checkHeader();
        await press('tab-reports');
        checkHeader();
      }
    );
  }
}
