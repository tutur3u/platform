import { render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InvoiceCreatedAt } from './invoice-created-at';

const createdAt = '2026-12-23T04:09:09.000Z';

describe('InvoiceCreatedAt', () => {
  it.each([
    ['Asia/Ho_Chi_Minh', '23/12/2026, 11:09:09'],
    ['America/New_York', '22/12/2026, 23:09:09'],
    ['UTC', '23/12/2026, 04:09:09'],
  ])('shows the time in the chosen zone %s on the server too', (zone, time) => {
    const element = <InvoiceCreatedAt timezone={zone} value={createdAt} />;
    expect(renderToString(element)).toContain(time);
    expect(render(element).container).toHaveTextContent(time);
  });

  it.each([null, '', 'auto', 'Not/A_Zone'])(
    'leaves the time to the browser when no zone is chosen (%j)',
    (zone) => {
      const element = <InvoiceCreatedAt timezone={zone} value={createdAt} />;
      const local = new Date(createdAt);
      const pad = (part: number) => String(part).padStart(2, '0');
      expect(renderToString(element)).not.toMatch(/\d{2}:\d{2}/);
      expect(render(element).container).toHaveTextContent(
        `${pad(local.getDate())}/${pad(local.getMonth() + 1)}/${local.getFullYear()}, ${pad(local.getHours())}:${pad(local.getMinutes())}:${pad(local.getSeconds())}`
      );
    }
  );

  it.each([null, 'not-a-date'])('shows a dash for %j', (value) => {
    const { container } = render(
      <InvoiceCreatedAt timezone="Asia/Ho_Chi_Minh" value={value} />
    );
    expect(container).toHaveTextContent('-');
  });
});
