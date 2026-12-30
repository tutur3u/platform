import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { EducationScreen } from './EducationScreen';
import { combineAttempts, formatEducationScore } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('EducationScreen', () => {
  it('sorts space-separated Postgres attempt timestamps newest-first and formats VI scores', () => {
    const combined = combineAttempts(
      [
        {
          id: 'a-old',
          completed: true,
          totalScore: 7.5,
          durationSeconds: 30,
          submittedAt: '2026-12-20 09:00:00+00',
        },
      ],
      [
        {
          id: 'a-new',
          completed: true,
          totalScore: 8.5,
          durationSeconds: 45,
          submittedAt: '2026-12-20 11:00:00+00',
        },
      ]
    );
    expect(combined.map((item) => item.id)).toEqual(['a-new', 'a-old']);
    expect(formatEducationScore(8.5, 'vi')).toBe('8,5');
  });

  it('shows tab-specific empty title for attempts and accessible stat labels in overview', async () => {
    const { getByText, queryByText } = await wrap(
      <EducationScreen
        status="empty"
        activeTab="attempts"
        onTabChange={jest.fn()}
        libraryTab="quizzes"
        onLibraryTabChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        attemptStatus="all"
        attemptSetId={null}
        attemptFilterSets={[]}
        onAttemptFiltersChange={jest.fn()}
        courseCount={0}
        quizCount={0}
        quizSetCount={0}
        flashcardCount={0}
        attemptCount={0}
        courses={[]}
        quizzes={[]}
        quizSets={[]}
        flashcards={[]}
        attempts={[]}
      />
    );

    expect(getByText('No attempts match the current filters.')).toBeTruthy();
    expect(queryByText('No courses yet.')).toBeNull();

    const { getByTestId, getByText: getOverviewText } = await wrap(
      <EducationScreen
        status="ready"
        locale="vi"
        activeTab="overview"
        onTabChange={jest.fn()}
        libraryTab="quizzes"
        onLibraryTabChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        attemptStatus="all"
        attemptSetId={null}
        attemptFilterSets={[]}
        onAttemptFiltersChange={jest.fn()}
        courseCount={1200}
        quizCount={10}
        quizSetCount={3}
        flashcardCount={25}
        attemptCount={4}
        courses={[]}
        quizzes={[]}
        quizSets={[]}
        flashcards={[]}
        attempts={[
          {
            id: 'att-1',
            learnerName: 'Minh',
            setName: 'Quiz 1',
            completed: true,
            totalScore: 8.5,
            durationSeconds: 60,
          },
        ]}
      />
    );

    expect(
      getByTestId('education-stat-courses').props.accessibilityLabel
    ).toContain('1.200');
    expect(getOverviewText('8,5')).toBeTruthy();
  });

  it('awaits async delete, displays error inside dialog, and applies attempt filters', async () => {
    const onDelete = jest.fn().mockRejectedValue(new Error('Delete denied'));
    const onAttemptFiltersChange = jest.fn();

    const { getByTestId, getAllByText } = await wrap(
      <EducationScreen
        status="ready"
        activeTab="courses"
        onTabChange={jest.fn()}
        libraryTab="quizzes"
        onLibraryTabChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        attemptStatus="all"
        attemptSetId={null}
        attemptFilterSets={[{ id: 's-1', name: 'Midterm' }]}
        onAttemptFiltersChange={onAttemptFiltersChange}
        courseCount={1}
        quizCount={0}
        quizSetCount={0}
        flashcardCount={0}
        attemptCount={0}
        courses={[{ id: 'c-1', name: 'Math', modulesCount: 2 }]}
        quizzes={[]}
        quizSets={[]}
        flashcards={[]}
        attempts={[]}
        canManage
        onDelete={onDelete}
      />
    );

    await fireEvent.press(getByTestId('education-course-delete-c-1'));
    const deleteBtns = getAllByText('Delete');
    await fireEvent.press(deleteBtns[deleteBtns.length - 1]!);
    expect(onDelete).toHaveBeenCalledWith({
      kind: 'course',
      id: 'c-1',
      label: 'Math',
    });
    expect(getByTestId('education-delete-error')).toBeTruthy();

    const { getByTestId: getAttemptTestId } = await wrap(
      <EducationScreen
        status="ready"
        activeTab="attempts"
        onTabChange={jest.fn()}
        libraryTab="quizzes"
        onLibraryTabChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        attemptStatus="completed"
        attemptSetId="s-1"
        attemptFilterSets={[{ id: 's-1', name: 'Midterm' }]}
        onAttemptFiltersChange={onAttemptFiltersChange}
        courseCount={0}
        quizCount={0}
        quizSetCount={0}
        flashcardCount={0}
        attemptCount={0}
        courses={[]}
        quizzes={[]}
        quizSets={[]}
        flashcards={[]}
        attempts={[]}
      />
    );
    await fireEvent.press(getAttemptTestId('education-attempts-filter-button'));
    await fireEvent.press(getAttemptTestId('education-attempts-clear-filters'));
    expect(onAttemptFiltersChange).toHaveBeenCalledWith('all', null);
  });

  it('shows only the general Education title and hides header buttons, tabs, search, and cached content on no-permission', async () => {
    const { getByText, queryByText, queryByTestId, rerender } = await wrap(
      <EducationScreen
        status="no-permission"
        activeTab="library"
        onTabChange={jest.fn()}
        libraryTab="quizzes"
        onLibraryTabChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        attemptStatus="all"
        attemptSetId={null}
        attemptFilterSets={[{ id: 's-1', name: 'Midterm' }]}
        onAttemptFiltersChange={jest.fn()}
        courseCount={1}
        quizCount={1}
        quizSetCount={0}
        flashcardCount={0}
        attemptCount={1}
        courses={[{ id: 'c-1', name: 'Private Course', modulesCount: 2 }]}
        quizzes={[
          {
            id: 'q-1',
            question: 'Secret question?',
            options: [{ id: 'option-a', value: 'A', isCorrect: true }],
          },
        ]}
        quizSets={[]}
        flashcards={[]}
        attempts={[]}
        canManage
        onCreate={jest.fn()}
      />
    );

    expect(getByText('Education')).toBeTruthy();
    expect(queryByTestId('education-tabs')).toBeNull();
    expect(queryByTestId('education-library-tabs')).toBeNull();
    expect(queryByTestId('education-search')).toBeNull();
    expect(queryByTestId('education-create-button')).toBeNull();
    expect(queryByTestId('education-attempts-filter-button')).toBeNull();
    expect(queryByText('Secret question?')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <EducationScreen
          status="no-permission"
          activeTab="attempts"
          onTabChange={jest.fn()}
          libraryTab="quizzes"
          onLibraryTabChange={jest.fn()}
          searchQuery=""
          onSearchChange={jest.fn()}
          attemptStatus="all"
          attemptSetId={null}
          attemptFilterSets={[]}
          onAttemptFiltersChange={jest.fn()}
          courseCount={0}
          quizCount={0}
          quizSetCount={0}
          flashcardCount={0}
          attemptCount={0}
          courses={[]}
          quizzes={[]}
          quizSets={[]}
          flashcards={[]}
          attempts={[]}
          canManage
          onCreate={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('education-attempts-filter-button')).toBeNull();
    expect(queryByTestId('education-tabs')).toBeNull();
  });
});
