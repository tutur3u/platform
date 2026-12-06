// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n';
import { createFixturePorts } from '../../lib/ports/fixture-ports';
import {
  createResearchQueryClient,
  ResearchDataProvider,
} from '../../lib/ports/provider';
import type { ExploreAnswer, ResearchPorts } from '../../lib/ports/types';
import { ReviewScreen } from '../review/review-screen';
import { PARAMS } from '../screen-harness';
import { AnswerCard } from './answer-card';
import { RelatedFindings } from './related-findings';

afterEach(cleanup);

const SAMPLE = '<b>x</b><';

function renderWithPorts(node: ReactNode, ports: ResearchPorts) {
  const rootRoute = createRootRoute({
    component: () => (
      <I18nProvider locale="en">
        <ResearchDataProvider
          ports={ports}
          client={createResearchQueryClient()}
        >
          {node}
        </ResearchDataProvider>
      </I18nProvider>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  return render(<RouterProvider router={router as never} />);
}

const sampleAnswer: ExploreAnswer = {
  id: 'answer-raw-markup',
  summary: `Summary ${SAMPLE}`,
  hops: [
    {
      id: 'hop-1',
      edgeId: 'edge-1',
      status: 'checked',
      statement: `Hop ${SAMPLE}`,
      source: { label: `Doc ${SAMPLE}`, href: null },
    },
  ],
  nodes: [
    { id: 'n1', label: `Node ${SAMPLE}`, onPath: true },
    { id: 'n2', label: 'Target', onPath: true },
  ],
  links: [{ from: 'n1', to: 'n2', status: 'checked' }],
  related: [
    {
      id: 'rel-1',
      title: `Title ${SAMPLE}`,
      detail: `Detail ${SAMPLE}`,
      kind: 'similar',
      hops: [],
      nodes: [],
      links: [],
    },
  ],
  saved: false,
};

describe('Extracted text renders literally in review and findings UI', () => {
  it('renders RelatedFindings list and table entries as text without creating HTML elements', async () => {
    const ports = createFixturePorts();
    renderWithPorts(<RelatedFindings answer={sampleAnswer} />, ports);

    expect(await screen.findByText(`Title ${SAMPLE}`)).toBeTruthy();
    expect(screen.getByText(`Detail ${SAMPLE}`)).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();

    fireEvent.mouseDown(screen.getByRole('radio', { name: 'Table' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Table' }));
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());
    expect(screen.getByText(`Title ${SAMPLE}`)).toBeTruthy();
    expect(screen.getByText(`Detail ${SAMPLE}`)).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
  });

  it('renders AnswerCard summary and evidence hops as text without creating HTML elements', async () => {
    const ports = createFixturePorts();
    renderWithPorts(
      <AnswerCard
        answer={sampleAnswer}
        params={PARAMS}
        confirming={false}
        saving={false}
        onConfirm={() => {}}
        onSave={() => {}}
      />,
      ports
    );

    expect(await screen.findByText(`Summary ${SAMPLE}`)).toBeTruthy();
    expect(screen.getByText(`Hop ${SAMPLE}`)).toBeTruthy();
    expect(screen.getByText(`Doc ${SAMPLE}`)).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
  });

  it('renders ReviewScreen claims and extracted source text literally without creating HTML elements', async () => {
    const base = createFixturePorts();
    const excerptText = `Extracted ${SAMPLE} trailing`;
    const start = excerptText.indexOf(SAMPLE);
    const ports: ResearchPorts = {
      ...base,
      reviewQueue: {
        counts: async () => ({ facts: 1, ideas: 0 }),
        load: async ({ lane }) => ({
          lane,
          answered: 0,
          total: 1,
          items: [
            {
              target: { kind: 'fact', id: 'fact-raw' },
              claim: `Claim ${SAMPLE}`,
              confidence: 0.72,
              uncertainty: 'single-source',
              excerpt: {
                documentId: 'doc-raw',
                fileName: 'raw.eml',
                page: 1,
                text: excerptText,
                spans: [
                  {
                    fileId: 'doc-raw',
                    page: 1,
                    start,
                    end: start + SAMPLE.length,
                  },
                ],
                href: null,
              },
            },
          ],
        }),
      },
    };

    renderWithPorts(<ReviewScreen params={PARAMS} />, ports);

    expect(await screen.findByText(`Claim ${SAMPLE}`)).toBeTruthy();
    expect(
      document.querySelector('[data-slot="source-text"]')?.textContent
    ).toBe(excerptText);
    expect(document.querySelector('mark')?.textContent).toBe(SAMPLE);
    expect(document.querySelector('b')).toBeNull();
  });
});
