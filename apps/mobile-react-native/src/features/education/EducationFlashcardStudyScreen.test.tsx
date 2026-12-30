import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { EducationFlashcardStudyScreen } from './EducationFlashcardStudyScreen';
import type { EducationFlashcard } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const CARDS: readonly EducationFlashcard[] = [
  { id: 'f-1', front: 'Bonjour', back: 'Hello' },
  { id: 'f-2', front: 'Merci', back: 'Thank you' },
];

describe('EducationFlashcardStudyScreen', () => {
  it('clamps active index if cards shrink and resets on scopeKey change', async () => {
    const { getByTestId, getByText, rerender } = await wrap(
      <EducationFlashcardStudyScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        cards={CARDS}
      />
    );

    await fireEvent.press(getByTestId('flashcard-next'));
    expect(getByText('Merci')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <EducationFlashcardStudyScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          cards={[CARDS[0]!]}
        />
      </ThemeProvider>
    );
    expect(getByText('Bonjour')).toBeTruthy();

    await fireEvent.press(getByTestId('flashcard-flip'));
    expect(getByText('Hello')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <EducationFlashcardStudyScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          cards={CARDS}
        />
      </ThemeProvider>
    );
    expect(getByText('Bonjour')).toBeTruthy();
  });

  it('uses generic no-permission description in VI', async () => {
    const { getByText, queryByText } = await wrap(
      <EducationFlashcardStudyScreen
        status="no-permission"
        locale="vi"
        cards={[]}
      />
    );

    expect(getByText('Không có quyền truy cập')).toBeTruthy();
    expect(queryByText(/project management/i)).toBeNull();
  });
});
