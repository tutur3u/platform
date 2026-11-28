import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Button } from './button';
import {
  FloatingBar,
  FloatingBarGroup,
  FloatingBarSeparator,
} from './floating-bar';
import { Tabs, TabsList, TabsTrigger } from './tabs';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './tooltip';

const read = (path: string) =>
  readFileSync(resolve(__dirname, path), 'utf8').replace(/\s+/g, ' ');

const css = read('../../floating-bar.css');

// Floating bars outside packages/ui that must use the shared tokens.
const BAR_SURFACES = [
  '../../../../hive-ui/src/components/hive/panels/tool-dock.tsx',
  '../../../../hive-ui/src/components/hive/hive-top-right-toolbar.tsx',
  '../../../../mind-ui/src/components/mind/mind-canvas-toolbar.tsx',
  '../../../../mind-ui/src/components/mind/mind-dashboard-view.tsx',
  '../../../../mind-ui/src/components/mind/mind-auto-save-island.tsx',
  '../../../../../apps/drive/src/app/[locale]/(dashboard)/[wsId]/drive/drive-selection-bar.tsx',
  '../../../../../apps/mail/src/app/[locale]/(dashboard)/[wsId]/thread-detail.tsx',
];

describe('floating bar tokens', () => {
  it('derives every inner radius from the outer radius and padding', () => {
    expect(css).toContain(
      '--radius-bar: min( var(--bar-radius-max), calc(var(--bar-control-height) / 2 + var(--bar-padding)) );'
    );
    expect(css).toContain('--bar-radius-max: 9999px;');
    expect(css).toContain(
      '--radius-bar-inner: max( 0.125rem, calc(var(--radius-bar) - var(--bar-padding)) );'
    );
    expect(css).toContain(
      '--radius-segment-inner: max( 0.125rem, calc(var(--radius-segment) - var(--segment-padding)) );'
    );
    expect(css).toContain(
      '--bar-separator-margin: calc(var(--bar-padding) - var(--bar-gap));'
    );
  });

  it('recomputes every derived value on each bar, below utilities', () => {
    const base = css.slice(css.indexOf('@layer base {'));
    const bar = base.slice(
      base.indexOf(':where([data-slot="floating-bar"])'),
      base.indexOf(':where([data-slot="tabs-list"])')
    );
    for (const name of [
      '--bar-separator-margin:',
      '--radius-bar:',
      '--radius-bar-inner:',
    ])
      expect(bar).toContain(name);
    expect(base).toContain(':where([data-slot="tabs-list"])');
  });

  it('keeps bar controls concentric under Sorbet pill controls', () => {
    expect(css).toMatch(
      /@layer components \{ :root\[data-ui="sorbet"\] :where\(\[data-slot="floating-bar"\]\) :where\( \[data-slot="button"\], \[data-slot="tooltip-trigger"\]\[data-size\], \[data-slot="input"\], \[data-slot="select-trigger"\] \) \{ --button-radius: var\(--radius-bar-inner\); --field-radius: var\(--radius-bar-inner\); \} \}/
    );
  });

  it('is loaded by the shared stylesheet', () => {
    expect(read('../../globals.css')).toContain(
      '@import "./floating-bar.css";'
    );
  });

  it('defines a theme-tinted elevation scale in the shared stylesheet', () => {
    const elevation = read('../../elevation.css');
    expect(read('../../floating-surface.css')).toContain(
      '@import "./elevation.css";'
    );
    expect(read('../../globals.css')).toContain(
      '@import "./floating-surface.css";'
    );
    for (const level of [1, 2, 3])
      expect(elevation).toContain(`--shadow-elevation-${level}:`);
    // Shadows mix the theme tokens, so neither theme casts pure black or a glow.
    expect(elevation).toMatch(
      /:root \{ --elevation-shadow: color-mix\(in oklab, var\(--foreground\)/
    );
    expect(elevation).toMatch(
      /\.dark \{ --elevation-shadow: color-mix\( in oklab, var\(--background\)/
    );
  });

  it('lets Sorbet set only the track radius for tabs', () => {
    const sorbet = read('../../sorbet-surfaces.css');
    expect(sorbet).toContain('--radius-segment: var(--sorbet-control-radius);');
    expect(sorbet).toContain('border-radius: var(--radius-segment-inner);');
    expect(sorbet).not.toMatch(/sorbet-control-radius\) - 4px/);
  });

  it.each(BAR_SURFACES)('%s uses FloatingBar', (file) => {
    const source = read(file);
    expect(source).toContain("from '@tuturuuu/ui/floating-bar'");
    expect(source).not.toMatch(/rounded-md border transition/);
  });
});

describe('FloatingBar', () => {
  it('renders a toolbar whose controls take the concentric tokens', () => {
    render(
      <FloatingBar aria-label="Message actions">
        <Button size="sm">Reply</Button>
        <FloatingBarSeparator data-testid="separator" />
        <FloatingBarGroup aria-label="Appearance">
          <Button aria-label="Dark" size="icon" />
        </FloatingBarGroup>
      </FloatingBar>
    );
    const bar = screen.getByRole('toolbar', { name: 'Message actions' });
    expect(bar).toHaveAttribute('data-slot', 'floating-bar');
    for (const token of [
      'rounded-(--radius-bar)',
      'p-(--bar-padding)',
      'gap-(--bar-gap)',
      '**:[&:is([data-slot=button],[data-slot=tooltip-trigger][data-size])]:rounded-(--radius-bar-inner)',
      '**:[&:is([data-slot=button],[data-slot=tooltip-trigger][data-size])]:h-(--bar-control-height)',
      '**:[&:is([data-slot=button],[data-slot=tooltip-trigger])]:data-[size=icon]:w-(--bar-control-height)',
    ])
      expect(bar.className).toContain(token);
    // A layout border would add to the inset and break the radius relation.
    expect(bar.className).not.toMatch(/(^|\s)border(\s|$)/);
    // One elevation level with a theme-tinted colour; a foreground-tinted
    // shadow glows in dark mode.
    expect(bar.className).toContain('shadow-elevation-2');
    expect(bar.className).not.toMatch(/shadow-foreground|shadow-(lg|xl|2xl)/);

    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute(
      'data-size',
      'icon'
    );
    expect(screen.getByRole('group', { name: 'Appearance' })).toHaveAttribute(
      'data-slot',
      'floating-bar-group'
    );
    const separator = screen.getByTestId('separator');
    expect(separator).toHaveAttribute('aria-hidden', 'true');
    expect(separator.className).toContain('h-(--bar-separator-height)');
    expect(separator.className).toContain('mx-(--bar-separator-margin)');
  });

  it('still reaches a Button wrapped in a tooltip trigger', () => {
    render(
      <TooltipProvider>
        <FloatingBar aria-label="Actions">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button aria-label="Reply" size="icon" />
            </TooltipTrigger>
            <TooltipContent>Reply</TooltipContent>
          </Tooltip>
        </FloatingBar>
      </TooltipProvider>
    );
    // The trigger's slot replaces the Button's; data-size is what the bar's
    // control selectors and the Sorbet rule match instead.
    const reply = screen.getByRole('button', { name: 'Reply' });
    expect(reply).toHaveAttribute('data-slot', 'tooltip-trigger');
    expect(reply).toHaveAttribute('data-size', 'icon');
    expect(css).toContain('[data-slot="tooltip-trigger"][data-size],');
    expect(reply.className).toContain('rounded-[var(--button-radius');
  });

  it('gives tabs a concentric track and triggers', () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
      </Tabs>
    );
    const list = screen.getByRole('tablist');
    expect(list.className).toContain('rounded-(--radius-segment)');
    expect(list.className).toContain('p-(--segment-padding)');
    const trigger = screen.getByRole('tab');
    expect(trigger.className).toContain('rounded-(--radius-segment-inner)');
    // The trigger fills the track's height, so a list with a taller height
    // still keeps the same padding above and below it as at the sides.
    expect(trigger.className).toContain('self-stretch');
    expect(trigger.className).not.toMatch(/(^|\s)h-/);
  });
});
