import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DateTimeField } from './date-time-field';

const labels = {
  datePlaceholder: 'Chọn ngày',
  timePlaceholder: 'Chọn giờ',
  timeLabel: 'Giờ bắt đầu',
};

afterEach(cleanup);

function open(locale: string, onChange = vi.fn()) {
  render(
    <DateTimeField
      id="meeting-date"
      labels={labels}
      locale={locale}
      onChange={onChange}
      value={new Date(2026, 11, 6, 14, 0)}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /2026/ }));
  return onChange;
}

it('names the months of the calendar in Vietnamese for vi', () => {
  open('vi');
  expect(screen.getAllByText(/tháng/i).length).toBeGreaterThan(0);
  expect(screen.queryByText(/December/)).toBeNull();
});

it('names the months of the calendar in English for en', () => {
  open('en-US');
  expect(screen.getAllByText(/December/).length).toBeGreaterThan(0);
});

it('labels the time select and shows placeholders without a value', () => {
  render(<DateTimeField labels={labels} locale="vi" onChange={vi.fn()} />);
  expect(screen.getByText(labels.datePlaceholder)).toBeTruthy();
  expect(screen.getByLabelText(labels.timeLabel)).toBeTruthy();
});
