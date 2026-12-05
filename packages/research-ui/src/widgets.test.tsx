import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AskBox } from './ask-box';
import { EvidenceList } from './evidence-list';
import { layoutPath, PATH_MAP_MAX_NODES, shortenLabel } from './path-layout';
import { PathMap } from './path-map';

const askLabels = {
  input: 'Ask',
  placeholder: 'Ask a question, or search for a name',
  submit: 'Ask',
  suggestions: 'Try:',
};

describe('AskBox', () => {
  it('asks the trimmed question on Enter, never an empty one', () => {
    const onAsk = vi.fn();
    const { rerender } = render(
      <AskBox
        value="   "
        suggestions={[]}
        labels={askLabels}
        onValueChange={() => {}}
        onAsk={onAsk}
      />
    );
    const field = screen.getByPlaceholderText(askLabels.placeholder);
    fireEvent.submit(field.closest('form') as HTMLFormElement);
    expect(onAsk).not.toHaveBeenCalled();
    rerender(
      <AskBox
        value="  How is Case 2291 connected?  "
        suggestions={[]}
        labels={askLabels}
        onValueChange={() => {}}
        onAsk={onAsk}
      />
    );
    fireEvent.submit(field.closest('form') as HTMLFormElement);
    expect(onAsk).toHaveBeenCalledWith('How is Case 2291 connected?');
  });

  it('asks a suggested question in one tap', () => {
    const onAsk = vi.fn();
    const onValueChange = vi.fn();
    render(
      <AskBox
        value=""
        suggestions={[{ id: 's1', question: 'What is missing?' }]}
        labels={askLabels}
        onValueChange={onValueChange}
        onAsk={onAsk}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'What is missing?' }));
    expect(onValueChange).toHaveBeenCalledWith('What is missing?');
    expect(onAsk).toHaveBeenCalledWith('What is missing?');
  });
});

describe('EvidenceList', () => {
  it('marks each hop Checked or Likely and links only safe sources', () => {
    render(
      <EvidenceList
        labels={{ list: 'Evidence', checked: 'Checked', likely: 'Likely' }}
        hops={[
          {
            id: 'a',
            status: 'checked',
            statement: 'Case 2291 names Harbor Logistics as respondent.',
            source: {
              label: 'case_file.pdf, p.2',
              href: 'https://files.example/case_file.pdf',
            },
          },
          {
            id: 'b',
            status: 'likely',
            statement: 'Harbor and Bayline share a director.',
            source: {
              label: '3 files',
              href: 'data:text/html,<script>alert(1)</script>',
            },
          },
        ]}
      />
    );
    const items = screen.getAllByRole('listitem');
    expect(items.map((item) => item.dataset.status)).toEqual([
      'checked',
      'likely',
    ]);
    expect(screen.getByText('Checked')).toBeTruthy();
    expect(screen.getByText('Likely')).toBeTruthy();
    expect(
      screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    ).toEqual(['https://files.example/case_file.pdf']);
    expect(screen.getByText('3 files').tagName).toBe('SPAN');
  });

  it('renders extracted text with tags and a trailing "<" literally', () => {
    const sample = '<b>x</b><';
    render(
      <EvidenceList
        labels={{ list: 'Evidence', checked: 'Checked', likely: 'Likely' }}
        hops={[
          {
            id: 'raw',
            status: 'checked',
            statement: `Finding ${sample}`,
            source: { label: `Source ${sample}`, href: null },
          },
        ]}
      />
    );
    expect(document.querySelector('b')).toBeNull();
    expect(screen.getByText(`Finding ${sample}`)).toBeTruthy();
    expect(screen.getByText(`Source ${sample}`)).toBeTruthy();
  });
});

describe('PathMap', () => {
  const graph = {
    nodes: [
      { id: 'case', label: 'Case 2291', onPath: true },
      { id: 'harbor', label: 'Harbor Logistics', onPath: true },
      { id: 'bayline', label: 'Bayline Ltd', onPath: true },
      { id: 'nguyen', label: 'T. Nguyen', onPath: false },
    ],
    links: [
      { from: 'case', to: 'harbor', status: 'checked' as const },
      { from: 'harbor', to: 'bayline', status: 'likely' as const },
      { from: 'harbor', to: 'nguyen', status: 'context' as const },
      { from: 'harbor', to: 'missing', status: 'context' as const },
    ],
  };

  it('lays out path nodes left to right and drops links to unknown nodes', () => {
    const layout = layoutPath(graph);
    const x = Object.fromEntries(layout.nodes.map((node) => [node.id, node.x]));
    expect(x.case).toBeLessThan(x.harbor as number);
    expect(x.harbor).toBeLessThan(x.bayline as number);
    expect(layout.links).toHaveLength(3);
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(node.r);
      expect(node.x).toBeLessThanOrEqual(layout.width - node.r);
      expect(node.y + node.r + 14).toBeLessThanOrEqual(layout.height);
    }
  });

  it('caps the node count and shortens labels by whole characters', () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      id: `n${index}`,
      label: `Node ${index}`,
      onPath: index < 4,
    }));
    expect(layoutPath({ nodes: many, links: [] }).nodes).toHaveLength(
      PATH_MAP_MAX_NODES
    );
    const short = shortenLabel('𡨸'.repeat(30));
    expect(short.isWellFormed()).toBe(true);
    expect(Array.from(short)).toHaveLength(18);
  });

  it('renders labels as text nodes and names the path for screen readers', () => {
    render(
      <PathMap
        label="Path: Case 2291, Harbor Logistics, Bayline Ltd"
        graph={{
          nodes: [
            ...graph.nodes,
            { id: 'x', label: '<script>alert(1)</script>', onPath: false },
          ],
          links: graph.links,
        }}
      />
    );
    const map = screen.getByRole('img', {
      name: 'Path: Case 2291, Harbor Logistics, Bayline Ltd',
    });
    expect(map.querySelectorAll('circle')).toHaveLength(5);
    expect(map.querySelector('script')).toBeNull();
    expect(
      [...map.querySelectorAll('text')].map((node) => node.textContent)
    ).toContain('<script>alert(1)<…');
    expect(map.querySelectorAll('line[stroke-dasharray]')).toHaveLength(1);
  });

  it('gives a shortened label its full text as the node title', () => {
    const long = 'Harbor Logistics Holding Company';
    render(
      <PathMap
        label="Path"
        graph={{
          nodes: [
            { id: 'long', label: long, onPath: true },
            { id: 'short', label: 'Case 2291', onPath: true },
          ],
          links: [],
        }}
      />
    );
    const map = screen.getByRole('img', { name: 'Path' });
    const title = (id: string) =>
      map.querySelector(`g[data-node="${id}"] > title`)?.textContent ?? null;
    expect(title('long')).toBe(long);
    expect(map.querySelector('g[data-node="long"] text')?.textContent).toBe(
      shortenLabel(long)
    );
    expect(title('short')).toBeNull();
  });
});
