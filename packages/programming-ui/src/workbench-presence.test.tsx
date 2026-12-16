// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PresenceStack } from './workbench-presence';

afterEach(cleanup);

describe('PresenceStack', () => {
  it('skips leading punctuation such as "[QA]" when extracting initials', () => {
    render(<PresenceStack names={['[QA] Meet Tester', 'Alice', '[[[]]]']} />);
    const group = screen.getByRole('img', {
      name: '[QA] Meet Tester, Alice, [[[]]]',
    });
    const initials = [...group.querySelectorAll('span')].map(
      (node) => node.textContent
    );
    expect(initials).toEqual(['Q', 'A', '?']);
    expect(group.textContent).not.toContain('[');
  });
});
