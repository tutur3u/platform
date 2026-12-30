import React from 'react';
import { render } from '@testing-library/react-native';
import type { Locale } from '../l10n';
import { ThemeProvider } from '../ui';
import * as placeholders from '../ui/placeholder';
import { buildSampleScreens } from './sampleScreens';

describe('All screens placeholder audit', () => {
  test.each<Locale>(['en', 'vi'])(
    'every rendered TextInput, TextField, TextArea, SearchField, Select, and DateField across all screens has a non-empty placeholder in %s',
    async (locale) => {
      const screens = buildSampleScreens(locale);
      const checked = jest.spyOn(placeholders, 'assertPlaceholder');
      let nativeInputs = 0;
      try {
        for (const { name, element } of screens) {
          const view = await render(
            <ThemeProvider reducedMotion>{element}</ThemeProvider>
          );
          const nodes = view.container.queryAll(
            (node) => node.type === 'TextInput'
          );
          nativeInputs += nodes.length;
          for (const node of nodes) {
            const placeholder = (node.props as { placeholder?: unknown })
              .placeholder;
            expect(typeof placeholder).toBe('string');
            expect(String(placeholder).trim().length).toBeGreaterThan(0);
          }
          await view.unmount();
          expect(name.length).toBeGreaterThan(0);
        }

        expect(nativeInputs).toBeGreaterThan(0);
        expect(checked.mock.calls.length + nativeInputs).toBeGreaterThan(40);
        for (const [, placeholder] of checked.mock.calls) {
          expect(placeholder.trim()).not.toBe('');
        }
      } finally {
        checked.mockRestore();
      }
    }
  );
});
