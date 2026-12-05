/**
 * Deterministic synthetic Explore answers for Lumen, in English and
 * Vietnamese. Hop status follows the shared fixture answers, so confirming a
 * link here, or in Review, shows it as checked everywhere.
 */
import type { ResearchLocale } from '../../../cloudflare/routing';
import {
  type FixtureRelated,
  RELATED_KESTREL,
  RELATED_TRANSFERS,
  RELATED_UNSIGNED,
  renderFixtureRelated,
} from './fixture-related';
import type { ExploreAnswer, ExploreSuggestion } from './types';

type Copy = Record<ResearchLocale, string>;

interface FixtureHop {
  id: string;
  edgeId: string;
  /** Checked from the start, or only once someone confirms it. */
  checkedAtStart: boolean;
  statement: Copy;
  source: Copy;
}

interface FixtureAnswer {
  id: string;
  /** Lower-case fragments that select this answer. */
  matches: string[];
  question: Copy;
  summary: Copy;
  hops: FixtureHop[];
  nodes: ExploreAnswer['nodes'];
  contextLinks: { from: string; to: string }[];
  related: FixtureRelated[];
}

const NODES = {
  case: { id: 'case-2291', label: 'Case 2291' },
  harbor: { id: 'harbor', label: 'Harbor Logistics' },
  bayline: { id: 'bayline', label: 'Bayline Ltd' },
  nguyen: { id: 'nguyen', label: 'T. Nguyen' },
  tran: { id: 'tran', label: 'M. Tran' },
  contract: { id: 'contract-c118', label: 'Contract C-118' },
} as const;

export const FIXTURE_ANSWERS: FixtureAnswer[] = [
  {
    id: 'answer-missing',
    matches: ['missing', 'thiếu', 'gap'],
    question: { en: 'What is missing?', vi: 'Còn thiếu gì?' },
    summary: {
      en: 'Contract C-118 has no signature page.',
      vi: 'Hợp đồng C-118 không có trang chữ ký.',
    },
    hops: [
      {
        id: 'hop-c118',
        edgeId: 'edge-c118-signature',
        checkedAtStart: false,
        statement: {
          en: 'A handwritten note says the signature page of C-118 is missing.',
          vi: 'Một ghi chú viết tay cho biết C-118 thiếu trang chữ ký.',
        },
        source: {
          en: 'handwritten_note_17.jpg, p.1',
          vi: 'handwritten_note_17.jpg, tr.1',
        },
      },
    ],
    nodes: [
      { ...NODES.contract, onPath: true },
      { ...NODES.nguyen, onPath: true },
      { ...NODES.harbor, onPath: false },
    ],
    contextLinks: [{ from: 'nguyen', to: 'harbor' }],
    related: [RELATED_UNSIGNED],
  },
  {
    id: 'answer-most-cases',
    matches: ['most cases', 'nhiều vụ', 'appears', 'xuất hiện'],
    question: {
      en: 'Who appears in the most cases?',
      vi: 'Ai xuất hiện trong nhiều vụ nhất?',
    },
    summary: {
      en: 'T. Nguyen, through Harbor Logistics.',
      vi: 'T. Nguyen, qua Harbor Logistics.',
    },
    hops: [
      {
        id: 'hop-nguyen-harbor',
        edgeId: 'edge-nguyen-harbor',
        checkedAtStart: false,
        statement: {
          en: 'T. Nguyen is named as director of Harbor Logistics.',
          vi: 'T. Nguyen được ghi là giám đốc của Harbor Logistics.',
        },
        source: {
          en: 'onboarding_form_0233.pdf, p.1',
          vi: 'onboarding_form_0233.pdf, tr.1',
        },
      },
      {
        id: 'hop-harbor-case',
        edgeId: 'edge-case-harbor',
        checkedAtStart: true,
        statement: {
          en: 'Case 2291 names Harbor Logistics as respondent.',
          vi: 'Vụ 2291 ghi Harbor Logistics là bị đơn.',
        },
        source: {
          en: 'case_file_2291.pdf, p.2',
          vi: 'case_file_2291.pdf, tr.2',
        },
      },
    ],
    nodes: [
      { ...NODES.nguyen, onPath: true },
      { ...NODES.harbor, onPath: true },
      { ...NODES.case, onPath: true },
      { ...NODES.tran, onPath: false },
    ],
    contextLinks: [{ from: 'nguyen', to: 'tran' }],
    related: [RELATED_KESTREL],
  },
  {
    id: 'answer-case-bayline',
    matches: ['2291', 'bayline', 'harbor'],
    question: {
      en: 'How is Case 2291 connected to Bayline Ltd?',
      vi: 'Vụ 2291 liên quan thế nào tới Bayline Ltd?',
    },
    summary: {
      en: 'Through Harbor Logistics, in two steps.',
      vi: 'Qua Harbor Logistics, trong hai bước.',
    },
    hops: [
      {
        id: 'hop-case-harbor',
        edgeId: 'edge-case-harbor',
        checkedAtStart: true,
        statement: {
          en: 'Case 2291 names Harbor Logistics as respondent.',
          vi: 'Vụ 2291 ghi Harbor Logistics là bị đơn.',
        },
        source: {
          en: 'case_file_2291.pdf, p.2',
          vi: 'case_file_2291.pdf, tr.2',
        },
      },
      {
        id: 'hop-harbor-bayline',
        edgeId: 'edge-shared-director',
        checkedAtStart: false,
        statement: {
          en: 'Harbor and Bayline share a director, T. Nguyen.',
          vi: 'Harbor và Bayline có chung giám đốc là T. Nguyen.',
        },
        source: { en: '3 files', vi: '3 tệp' },
      },
    ],
    nodes: [
      { ...NODES.case, onPath: true },
      { ...NODES.harbor, onPath: true },
      { ...NODES.bayline, onPath: true },
      { ...NODES.nguyen, onPath: false },
    ],
    contextLinks: [
      { from: 'harbor', to: 'nguyen' },
      { from: 'bayline', to: 'nguyen' },
    ],
    related: [RELATED_KESTREL, RELATED_TRANSFERS],
  },
];

export function fixtureSuggestions(
  locale: ResearchLocale
): ExploreSuggestion[] {
  return [...FIXTURE_ANSWERS].reverse().map((answer) => ({
    id: answer.id,
    question: answer.question[locale],
  }));
}

export function matchFixtureAnswer(question: string): FixtureAnswer | null {
  const normalized = question.normalize('NFKC').toLowerCase();
  return (
    FIXTURE_ANSWERS.find((answer) =>
      answer.matches.some((fragment) => normalized.includes(fragment))
    ) ?? null
  );
}

/** Builds the answer with each hop's current status. */
export function renderFixtureAnswer(
  answer: FixtureAnswer,
  locale: ResearchLocale,
  isConfirmed: (edgeId: string) => boolean,
  saved: boolean
): ExploreAnswer {
  const hops = answer.hops.map((hop) => ({
    id: hop.id,
    edgeId: hop.edgeId,
    status:
      hop.checkedAtStart || isConfirmed(hop.edgeId)
        ? ('checked' as const)
        : ('likely' as const),
    statement: hop.statement[locale],
    source: { label: hop.source[locale], href: null },
  }));
  const path = answer.nodes.filter((node) => node.onPath);
  return {
    id: answer.id,
    summary: answer.summary[locale],
    hops,
    nodes: answer.nodes.map((node) => ({ ...node })),
    links: [
      ...path.slice(1).map((node, index) => ({
        from: path[index]?.id ?? node.id,
        to: node.id,
        status: hops[index]?.status ?? ('likely' as const),
      })),
      ...answer.contextLinks.map((link) => ({
        ...link,
        status: 'context' as const,
      })),
    ],
    related: answer.related.map((finding) =>
      renderFixtureRelated(finding, locale)
    ),
    saved,
  };
}
