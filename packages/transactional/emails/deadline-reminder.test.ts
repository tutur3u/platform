import { render } from '@react-email/render';
import { describe, expect, it } from 'vitest';
import DeadlineReminderEmail from './deadline-reminder';

const DUE = '2026-12-22T10:00:00Z';

// Some ICU versions put a narrow no-break space before AM and PM.
async function renderText(props: { dueDate?: string; timeZone?: string }) {
  const html = await render(DeadlineReminderEmail(props));
  return html.replace(/\s+/gu, ' ');
}

describe('DeadlineReminderEmail due time', () => {
  it("shows the due time in the reader's zone and names the zone", async () => {
    const html = await renderText({
      dueDate: DUE,
      timeZone: 'Asia/Ho_Chi_Minh',
    });

    expect(html).toContain('Tue, Dec 22');
    expect(html).toContain('5:00 PM GMT+7');
  });

  it("moves the day when the reader's zone is already past midnight", async () => {
    const html = await renderText({
      dueDate: '2026-12-22T18:00:00Z',
      timeZone: 'Asia/Ho_Chi_Minh',
    });

    expect(html).toContain('Wed, Dec 23');
    expect(html).toContain('1:00 AM GMT+7');
  });

  it("uses the server's zone, with its name, when no zone is given", async () => {
    const expected = new Date(DUE)
      .toLocaleString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      })
      .replace(/\s+/gu, ' ');

    expect(await renderText({ dueDate: DUE })).toContain(expected);
  });

  it('still says "soon" without a due date', async () => {
    expect(await renderText({ timeZone: 'Asia/Ho_Chi_Minh' })).toContain(
      'soon'
    );
  });
});
