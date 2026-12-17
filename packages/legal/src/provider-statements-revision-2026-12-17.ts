import type { LegalDocument, LegalLocale, LegalSection } from './types';

export const PROVIDER_STATEMENTS_LEGAL_DATE = '2026-12-17';

type EditedKind = 'privacy' | 'subprocessors';

/**
 * Exact edits that shorten the statements about providers and retention. The
 * baseline documents keep the old text so earlier versions stay reproducible.
 */
export const PROVIDER_STATEMENT_EDITS: Record<
  EditedKind,
  Record<LegalLocale, readonly (readonly [oldText: string, newText: string])[]>
> = {
  privacy: {
    en: [
      [
        'AI request metadata is retained for **365 days by default**. Prompt, output, tool-argument and tool-result capture is **off by default**; when a workspace explicitly enables it, captured AI content is retained for **30 days by default**. Workspace controls or enterprise terms may shorten or extend applicable periods. ',
        '',
      ],
      [
        ' Where required, Tuturuuu uses recognized transfer mechanisms and supplementary safeguards.',
        '',
      ],
      [
        ' Applicable no-training or data-control settings are propagated to supported providers.',
        '',
      ],
      [' and as configured by the customer', ''],
      [' for a limited rotation period', ''],
      [
        'The maintained [Subprocessor Registry](/legal/subprocessors) lists purpose, data categories, regions and privacy information.',
        'See the [Subprocessor Registry](/legal/subprocessors).',
      ],
    ],
    vi: [
      [
        '\n\nSiêu dữ liệu yêu cầu AI mặc định lưu **365 ngày**. Việc ghi lại lời nhắc, đầu ra, tham số và kết quả công cụ **mặc định tắt**; nếu được bật rõ ràng, nội dung AI mặc định lưu **30 ngày**. Cấu hình không gian làm việc hoặc thỏa thuận doanh nghiệp có thể điều chỉnh thời hạn.',
        '',
      ],
      [
        ' Khi cần, chúng tôi dùng cơ chế chuyển dữ liệu được công nhận và biện pháp bổ sung.',
        '',
      ],
      [
        ' Các tùy chọn không huấn luyện và kiểm soát dữ liệu được chuyển tới nhà cung cấp có hỗ trợ.',
        '',
      ],
      [' và theo cấu hình của khách hàng', ''],
      [' trong chu kỳ giới hạn', ''],
      [
        '[Danh mục bên xử lý phụ](/legal/subprocessors) duy trì mục đích, loại dữ liệu, khu vực và thông tin quyền riêng tư.',
        'Xem [Danh mục bên xử lý phụ](/legal/subprocessors).',
      ],
    ],
  },
  subprocessors: {
    en: [
      ['Tuturuuu uses vetted providers to', 'Tuturuuu uses providers to'],
      [
        'AI model providers are engaged only when a workspace uses an enabled model. ',
        '',
      ],
      [
        ' Tuturuuu evaluates contractual, privacy and security controls and propagates supported no-training and retention options.',
        '',
      ],
    ],
    vi: [
      [
        'Tuturuuu dùng nhà cung cấp đã đánh giá để',
        'Tuturuuu dùng nhà cung cấp để',
      ],
      [
        'Nhà cung cấp mô hình AI chỉ được dùng khi không gian làm việc gọi mô hình đã bật. ',
        '',
      ],
      [
        ' Tuturuuu đánh giá điều khoản, quyền riêng tư và bảo mật, đồng thời chuyển tiếp tùy chọn không huấn luyện và lưu giữ khi được hỗ trợ.',
        '',
      ],
    ],
  },
};

/**
 * Edits to the mobile sections, which the baseline documents do not have.
 * Crashlytics keeps crash reports longer than two months, so neither document
 * states one period for both Firebase services.
 */
export const FIREBASE_PERIOD_EDITS: typeof PROVIDER_STATEMENT_EDITS = {
  privacy: {
    en: [
      [
        'Google keeps this data for at most two months at the user level; we have turned off',
        'We have turned off',
      ],
    ],
    vi: [
      [
        'Google giữ dữ liệu này tối đa hai tháng ở cấp người dùng; chúng tôi đã tắt',
        'Chúng tôi đã tắt',
      ],
    ],
  },
  subprocessors: {
    en: [[' Retention at the provider: up to 2 months at user level.', '']],
    vi: [
      [' Thời gian lưu tại nhà cung cấp: tối đa 2 tháng ở cấp người dùng.', ''],
    ],
  },
};

/** Applies the baseline edits. Throws when a source sentence is missing, so an edit cannot be skipped silently. */
export function applyProviderStatementEdits(
  sections: readonly LegalSection[],
  kind: EditedKind,
  locale: LegalLocale
): LegalSection[] {
  return applyEdits(sections, kind, PROVIDER_STATEMENT_EDITS[kind][locale]);
}

/** Applies the baseline and mobile-section edits to a document that has both. */
export function applyPublishedProviderEdits(
  sections: readonly LegalSection[],
  kind: EditedKind,
  locale: LegalLocale
): LegalSection[] {
  return applyEdits(sections, kind, [
    ...PROVIDER_STATEMENT_EDITS[kind][locale],
    ...FIREBASE_PERIOD_EDITS[kind][locale],
  ]);
}

function applyEdits(
  sections: readonly LegalSection[],
  kind: EditedKind,
  edits: readonly (readonly [oldText: string, newText: string])[]
): LegalSection[] {
  let edited = [...sections];
  for (const [oldText, newText] of edits) {
    if (!edited.some((section) => section.content.includes(oldText)))
      throw new Error(`Missing ${kind} text: ${oldText}`);
    edited = edited.map((section) => ({
      ...section,
      content: section.content.replace(oldText, newText),
    }));
  }
  return edited;
}

/** Dated canonical publication of the Subprocessor Registry with those edits. */
export function proposeProviderStatementsLegalPublication(
  document: LegalDocument
): LegalDocument {
  if (document.kind !== 'subprocessors') return document;
  return {
    ...document,
    sections: applyPublishedProviderEdits(
      document.sections,
      'subprocessors',
      document.locale
    ),
    // Some AI features, such as task search, run in the background.
    summaryRows: document.summaryRows.filter(
      (row) => row.topic !== 'Conditional use' && row.topic !== 'Có điều kiện'
    ),
    effectiveDate: PROVIDER_STATEMENTS_LEGAL_DATE,
    publishedDate: PROVIDER_STATEMENTS_LEGAL_DATE,
    version: PROVIDER_STATEMENTS_LEGAL_DATE,
    reviewRequired: true,
  };
}
