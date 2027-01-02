import { parseInvoiceDetails } from '../src/data/invoices';
import { parseChildDetail } from '../src/data/models';
import { parseMessage } from '../src/data/message';
import { parseNotices } from '../src/data/notices';
import { parseReport, parseReports } from '../src/data/reports';
import {
  demoDetail,
  demoInvoice,
  demoMessage,
  demoNotices,
  demoRecords,
  demoReports,
} from '../src/internal/demo';
import { childA, childB } from '../src/internal/family';

describe.each(['en', 'vi'] as const)('%s demo family', (language) => {
  test.each([childA, childB])('child %s reads consistently', (id) => {
    const [report] = parseReports(demoReports(id, language)).reports;
    const { invoice } = parseInvoiceDetails(demoInvoice(id, language));
    const [listed] = parseChildDetail(demoDetail(id, language)).invoices;
    const line = invoice.lines[0];
    expect(invoice.classes).toEqual([report?.className]);
    expect(listed?.amount).toBe(invoice.amount);
    for (const value of [
      invoice.amount,
      invoice.paidAmount,
      invoice.discount,
      invoice.rounding,
      line?.price,
      line?.total,
    ])
      expect(value).toMatch(/^\d+$/u);
    expect(Number(line?.total) - Number(invoice.discount)).toBe(
      Number(invoice.amount)
    );
    expect(() =>
      parseReport({
        child: demoReports(id, language).child,
        report: {
          ...demoReports(id, language).reports[0],
          records: demoRecords(id, language),
        },
      })
    ).not.toThrow();
  });

  test('every notice parses', () => {
    expect(parseNotices(demoNotices(language))).toHaveLength(4);
    expect(parseMessage(demoMessage(language)).blocks).toHaveLength(3);
  });
});
