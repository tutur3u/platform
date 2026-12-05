/**
 * Synthetic "Also worth a look" findings for the Explore fixtures. Each one
 * carries its own evidence and path, so opening it shows the finding itself.
 * Every name, case and amount is invented.
 */
import type { ResearchLocale } from '../../../cloudflare/routing';
import type { RelatedFinding } from './types';

type Copy = Record<ResearchLocale, string>;

export interface FixtureRelated {
  id: string;
  kind: RelatedFinding['kind'];
  title: Copy;
  detail: Copy;
  /** Each step of the finding's path, in order; not yet checked by anyone. */
  evidence: { id: string; statement: Copy; source: Copy }[];
  /** Nodes along the path, in order. */
  path: { id: string; label: string }[];
}

export const RELATED_KESTREL: FixtureRelated = {
  id: 'related-kestrel',
  kind: 'similar',
  title: {
    en: 'Kestrel Co. looks similar to Harbor',
    vi: 'Kestrel Co. trông giống Harbor',
  },
  detail: {
    en: 'Same industry and address area, not yet linked',
    vi: 'Cùng ngành và khu vực địa chỉ, chưa được liên kết',
  },
  evidence: [
    {
      id: 'kestrel-transfer',
      statement: {
        en: 'Harbor Logistics sent 310,000,000 VND to Kestrel Co. on 2 November 2023.',
        vi: 'Harbor Logistics chuyển 310.000.000 VND cho Kestrel Co. ngày 2/11/2023.',
      },
      source: {
        en: 'transfer_ledger_2023.xlsx, p.3',
        vi: 'transfer_ledger_2023.xlsx, tr.3',
      },
    },
    {
      id: 'kestrel-district',
      statement: {
        en: 'Kestrel Co. lists an address in District 1, like Harbor Logistics.',
        vi: 'Kestrel Co. ghi địa chỉ ở Quận 1, giống Harbor Logistics.',
      },
      source: {
        en: 'onboarding_form_0311.pdf, p.1',
        vi: 'onboarding_form_0311.pdf, tr.1',
      },
    },
  ],
  path: [
    { id: 'kestrel', label: 'Kestrel Co.' },
    { id: 'harbor', label: 'Harbor Logistics' },
    { id: 'district-1', label: 'District 1' },
  ],
};

export const RELATED_UNSIGNED: FixtureRelated = {
  id: 'related-unsigned',
  kind: 'gap',
  title: {
    en: 'Two more contracts lack a signature date',
    vi: 'Thêm hai hợp đồng thiếu ngày ký',
  },
  detail: {
    en: 'Both from the 2022 onboarding batch',
    vi: 'Đều thuộc đợt hồ sơ năm 2022',
  },
  evidence: [
    {
      id: 'unsigned-c121',
      statement: {
        en: 'Contract C-121 has a signature line but no date.',
        vi: 'Hợp đồng C-121 có dòng chữ ký nhưng không có ngày.',
      },
      source: {
        en: 'contract_c121.pdf, p.3',
        vi: 'contract_c121.pdf, tr.3',
      },
    },
    {
      id: 'unsigned-c124',
      statement: {
        en: 'Contract C-124 has a signature line but no date.',
        vi: 'Hợp đồng C-124 có dòng chữ ký nhưng không có ngày.',
      },
      source: {
        en: 'contract_c124.pdf, p.2',
        vi: 'contract_c124.pdf, tr.2',
      },
    },
  ],
  path: [
    { id: 'contract-c121', label: 'Contract C-121' },
    { id: 'batch-2022', label: '2022 onboarding batch' },
    { id: 'contract-c124', label: 'Contract C-124' },
  ],
};

export const RELATED_TRANSFERS: FixtureRelated = {
  id: 'related-transfers',
  kind: 'pattern',
  title: {
    en: 'Two more transfers of 1.24 billion ₫',
    vi: 'Thêm hai khoản chuyển 1,24 tỷ ₫',
  },
  detail: {
    en: 'Both within a week of a case filing',
    vi: 'Cả hai trong vòng một tuần sau khi vụ được nộp',
  },
  evidence: [
    {
      id: 'transfers-filed',
      statement: {
        en: 'Case 2291 against Harbor Logistics was filed on 2 November 2023.',
        vi: 'Vụ 2291 với Harbor Logistics được nộp ngày 2/11/2023.',
      },
      source: {
        en: 'case_file_2291.pdf, p.2',
        vi: 'case_file_2291.pdf, tr.2',
      },
    },
    {
      id: 'transfers-ledger',
      statement: {
        en: 'Harbor Logistics sent 1,240,000,000 VND to Bayline Ltd on 4 and 6 November 2023.',
        vi: 'Harbor Logistics chuyển 1.240.000.000 VND cho Bayline Ltd ngày 4 và 6/11/2023.',
      },
      source: {
        en: 'transfer_ledger_2023.xlsx, p.3',
        vi: 'transfer_ledger_2023.xlsx, tr.3',
      },
    },
  ],
  path: [
    { id: 'case-2291', label: 'Case 2291' },
    { id: 'harbor', label: 'Harbor Logistics' },
    { id: 'bayline', label: 'Bayline Ltd' },
  ],
};

/** The finding in the reader's language, with its own evidence and path. */
export function renderFixtureRelated(
  finding: FixtureRelated,
  locale: ResearchLocale
): RelatedFinding {
  return {
    id: finding.id,
    kind: finding.kind,
    title: finding.title[locale],
    detail: finding.detail[locale],
    hops: finding.evidence.map((step, index) => ({
      id: `${finding.id}:${step.id}`,
      edgeId: `${finding.id}:${index}`,
      status: 'likely' as const,
      statement: step.statement[locale],
      source: { label: step.source[locale], href: null },
    })),
    nodes: finding.path.map((node) => ({ ...node, onPath: true })),
    links: finding.path.slice(1).map((node, index) => ({
      from: finding.path[index]?.id ?? node.id,
      to: node.id,
      status: 'likely' as const,
    })),
  };
}
