import { render, screen } from '@testing-library/react';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { describe, expect, it, vi } from 'vitest';
import { ToolbarButton } from './toolbar-controls';
import { ToolbarLabelsProvider } from './toolbar-labels';

function button(id: string, labels?: Record<string, string>) {
  const control = (
    <ToolbarButton id={id} icon={<span />} pressed={false} onClick={vi.fn()} />
  );
  render(
    <TooltipProvider>
      {labels ? (
        <ToolbarLabelsProvider labels={labels}>{control}</ToolbarLabelsProvider>
      ) : (
        control
      )}
    </TooltipProvider>
  );
}

describe('toolbar labels', () => {
  it('uses the app bundle label when one is provided', () => {
    button('bold', { bold: 'In đậm' });
    expect(screen.getByRole('button', { name: 'In đậm' })).toBeTruthy();
  });

  it('keeps the English default for keys an app leaves out', () => {
    button('italic', { bold: 'In đậm' });
    expect(screen.getByRole('button', { name: 'Italic' })).toBeTruthy();
  });
});
