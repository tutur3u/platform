import { fireEvent, render, screen } from '@testing-library/react-native';
import { createPreview } from '../src/internal/preview';
import { reportId } from '../src/internal/family';
import { App } from '../src/ui/app';

test('the internal family opens offline in either language without credentials', async () => {
  const services = createPreview();
  await render(<App services={services} deviceLanguage="en" />);
  await fireEvent.press(await screen.findByText('Tiếng Việt'));
  expect(screen.queryByTestId('passwordField')).toBeNull();
  await fireEvent.press(await screen.findByText('Xem gia đình mẫu'));
  expect(await screen.findByTestId('report-' + reportId)).toBeOnTheScreen();
  expect(
    screen.getByText('Bản thử nghiệm • Dữ liệu giả lập')
  ).toBeOnTheScreen();
  expect(await services.auth.accessToken()).toBeNull();
});
