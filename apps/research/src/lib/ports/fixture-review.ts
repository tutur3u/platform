/**
 * Deterministic synthetic review data for project #1 (Lumen) in a regulated
 * domain (compliance and finance). Every name, case and amount is invented.
 * Spans are computed from the page text, so each one covers its quote
 * exactly; `spanOf` throws if a quote is missing or ambiguous.
 */
import type { SourceSpan } from '@tuturuuu/research-core';
import type { ReviewQueueItem, UncertaintyReason } from './types';

interface FixturePage {
  documentId: string;
  fileName: string;
  page: number;
  text: string;
}

export const FIXTURE_PAGES = {
  onboarding: {
    documentId: 'doc-onboarding-0233',
    fileName: 'onboarding_form_0233.pdf',
    page: 1,
    text: 'Company: Harbor Logistics JSC · Registered: 14/03/2019 · Director: Nguyen T. · Address: 12 Bến Nghé, District 1',
  },
  caseFile: {
    documentId: 'doc-case-2291',
    fileName: 'case_file_2291.pdf',
    page: 2,
    text: 'Case 2291. Respondent: Harbor Logistics JSC. Filed 02/11/2023 with the city court. Claim value: 1.24 billion ₫.',
  },
  minutes: {
    documentId: 'doc-bayline-minutes',
    fileName: 'bayline_board_minutes.docx',
    page: 1,
    text: 'Board of Bayline Ltd, meeting of 5 June 2022. Present: T. Nguyen (director), L. Pham (secretary). Resolution: open a settlement account.',
  },
  ledger: {
    documentId: 'doc-ledger-2023',
    fileName: 'transfer_ledger_2023.xlsx',
    page: 3,
    text: '2023-11-02 · Harbor Logistics JSC → Kestrel Co. · 310,000,000 VND · ref HL-0455\n2023-11-04 · Harbor Logistics JSC → Bayline Ltd · 1,240,000,000 VND · ref HL-0457\n2023-11-06 · Harbor Logistics JSC → Bayline Ltd · 1,240,000,000 VND · ref HL-0461',
  },
  note: {
    documentId: 'doc-note-17',
    fileName: 'handwritten_note_17.jpg',
    page: 1,
    // U+21A38 (a Nôm character) is two UTF-16 units; spans after it count both.
    text: 'Gặp anh Nguyễn ở chi nhánh 𡨸 Quận 1, ký hợp đồng C-118 ngày 20/05/2022, thiếu trang chữ ký.',
  },
  mailbox: {
    documentId: 'doc-kyc-mailbox',
    fileName: 'kyc_mailbox.mbox',
    page: 4,
    text: 'From: compliance@harbor.example\nTo: onboarding@bayline.example\nSubject: Director change\nT. Nguyen replaced by M. Tran on 01/07/2023, effective immediately.',
  },
} satisfies Record<string, FixturePage>;

export function spanOf(page: FixturePage, quote: string): SourceSpan {
  const start = page.text.indexOf(quote);
  if (start < 0 || page.text.indexOf(quote, start + 1) >= 0)
    throw new Error(`Fixture quote must occur exactly once: ${quote}`);
  return {
    fileId: page.documentId,
    page: page.page,
    start,
    end: start + quote.length,
  };
}

function item(
  kind: 'fact' | 'edge',
  id: string,
  claim: string,
  confidence: number,
  page: FixturePage,
  quotes: string[],
  uncertainty: UncertaintyReason
): ReviewQueueItem {
  return {
    target: { kind, id },
    claim,
    confidence,
    excerpt: {
      documentId: page.documentId,
      fileName: page.fileName,
      page: page.page,
      text: page.text,
      spans: quotes.map((quote) => spanOf(page, quote)),
      href: null,
    },
    uncertainty,
  };
}

const P = FIXTURE_PAGES;

export function fixtureFacts(): ReviewQueueItem[] {
  return [
    item(
      'fact',
      'fact-harbor-registered',
      'Harbor Logistics was registered on 14 March 2019.',
      0.64,
      P.onboarding,
      ['Harbor Logistics JSC', '14/03/2019'],
      'ambiguous-date'
    ),
    item(
      'fact',
      'fact-harbor-director',
      'Nguyen T. is a director of Harbor Logistics.',
      0.71,
      P.onboarding,
      ['Director: Nguyen T.'],
      'name-variant'
    ),
    item(
      'fact',
      'fact-case-respondent',
      'Case 2291 names Harbor Logistics as respondent.',
      0.82,
      P.caseFile,
      ['Respondent: Harbor Logistics JSC'],
      'single-source'
    ),
    item(
      'fact',
      'fact-case-filed',
      'Case 2291 was filed on 2 November 2023.',
      0.58,
      P.caseFile,
      ['Filed 02/11/2023'],
      'ambiguous-date'
    ),
    item(
      'fact',
      'fact-transfer-1124',
      'Harbor Logistics sent 1.24 billion ₫ to Bayline Ltd on 4 November 2023.',
      0.69,
      P.ledger,
      [
        '2023-11-04 · Harbor Logistics JSC → Bayline Ltd',
        '1,240,000,000 VND · ref HL-0457',
      ],
      'blurry-scan'
    ),
    item(
      'fact',
      'fact-contract-c118',
      'Contract C-118 was signed on 20 May 2022.',
      0.42,
      P.note,
      ['ký hợp đồng C-118 ngày 20/05/2022'],
      'handwriting'
    ),
    item(
      'fact',
      'fact-director-change',
      'M. Tran replaced T. Nguyen as director on 1 July 2023.',
      0.55,
      P.mailbox,
      ['T. Nguyen replaced by M. Tran on 01/07/2023'],
      'conflicting-sources'
    ),
    item(
      'fact',
      'fact-bayline-director',
      'T. Nguyen is a director of Bayline Ltd.',
      0.77,
      P.minutes,
      ['T. Nguyen (director)'],
      'name-variant'
    ),
  ];
}

/** Ideas are proposed links between entities, reviewed on the same card. */
export function fixtureIdeas(): ReviewQueueItem[] {
  return [
    item(
      'edge',
      'edge-shared-director',
      'Harbor Logistics and Bayline Ltd share a director, T. Nguyen.',
      0.61,
      P.minutes,
      ['Bayline Ltd', 'T. Nguyen (director)'],
      'name-variant'
    ),
    item(
      'edge',
      'edge-repeat-transfer',
      'The same 1.24 billion ₫ transfer to Bayline Ltd repeats two days apart.',
      0.52,
      P.ledger,
      [
        '2023-11-04 · Harbor Logistics JSC → Bayline Ltd',
        '2023-11-06 · Harbor Logistics JSC → Bayline Ltd',
      ],
      'single-source'
    ),
    item(
      'edge',
      'edge-c118-signature',
      'Contract C-118 is missing its signature page.',
      0.48,
      P.note,
      ['thiếu trang chữ ký'],
      'handwriting'
    ),
  ];
}
