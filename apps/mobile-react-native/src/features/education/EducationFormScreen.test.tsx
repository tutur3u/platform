import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { EducationFormScreen } from './EducationFormScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('EducationFormScreen', () => {
  it('shows validation errors on blank course, quizSet, and flashcard save', async () => {
    const onSaveCourse = jest.fn();
    const { getByTestId } = await wrap(
      <EducationFormScreen
        kind="course"
        status="ready"
        onSaveCourse={onSaveCourse}
      />
    );
    await fireEvent.press(getByTestId('education-form-save'));
    expect(onSaveCourse).not.toHaveBeenCalled();
    expect(getByTestId('education-form-validation-error')).toBeTruthy();

    const onSaveQuizSet = jest.fn();
    const { getByTestId: getQuizSetTestId } = await wrap(
      <EducationFormScreen
        kind="quizSet"
        status="ready"
        onSaveQuizSet={onSaveQuizSet}
      />
    );
    await fireEvent.press(getQuizSetTestId('education-form-save'));
    expect(onSaveQuizSet).not.toHaveBeenCalled();
    expect(getQuizSetTestId('education-form-validation-error')).toBeTruthy();

    const onSaveFlashcard = jest.fn();
    const { getByTestId: getFlashcardTestId } = await wrap(
      <EducationFormScreen
        kind="flashcard"
        status="ready"
        onSaveFlashcard={onSaveFlashcard}
      />
    );
    await fireEvent.press(getFlashcardTestId('education-form-save'));
    expect(onSaveFlashcard).not.toHaveBeenCalled();
    expect(getFlashcardTestId('education-form-validation-error')).toBeTruthy();
  });

  it('resets typed text on scopeKey change and stays read-only without canManage', async () => {
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <EducationFormScreen
        kind="course"
        status="ready"
        scopeKey="acct-1:ws-1"
        canManage
        onSaveCourse={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('course-name-input'), 'Biology 101');
    await rerender(
      <ThemeProvider mode="light">
        <EducationFormScreen
          kind="course"
          status="ready"
          scopeKey="acct-2:ws-2"
          canManage={false}
          onSaveCourse={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('course-name-input').props.value).toBe('');
    expect(getByTestId('course-name-input').props.editable).toBe(false);
    expect(queryByTestId('education-form-save')).toBeNull();
  });

  it('uses generic no-permission description', async () => {
    const { getByText, queryByText } = await wrap(
      <EducationFormScreen kind="course" status="no-permission" />
    );

    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText(/project management/i)).toBeNull();
  });

  it('shows only the general Education title on no-permission even when editing a course', async () => {
    const { getByText, queryByText } = await wrap(
      <EducationFormScreen
        kind="course"
        status="no-permission"
        initialCourse={{ id: 'c-1', name: 'Private Track', modulesCount: 3 }}
      />
    );

    expect(getByText('Education')).toBeTruthy();
    expect(queryByText('Edit course')).toBeNull();
    expect(queryByText('Create course')).toBeNull();
    expect(queryByText('Private Track')).toBeNull();
  });

  it('asks before leaving with unsaved text on header Back and Android BackHandler', async () => {
    const onBack = jest.fn();
    let backListener: (() => boolean) | null = null;
    const removeSpy = jest.fn(() => {
      backListener = null;
    });
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backListener = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: removeSpy };
      });

    try {
      const { getByLabelText, getByTestId, getByText, queryByTestId } =
        await wrap(
          <EducationFormScreen
            kind="course"
            status="ready"
            scopeKey="acct-1:ws-1"
            canManage
            onSaveCourse={jest.fn()}
            onBack={onBack}
          />
        );

      // Clean form does not register an Android back interceptor.
      expect(backListener).toBeNull();

      await fireEvent.changeText(
        getByTestId('course-name-input'),
        'Chemistry 101'
      );
      expect(backListener).not.toBeNull();

      // Header Back asks before leaving.
      await fireEvent.press(getByLabelText('Back'));
      expect(getByTestId('education-form-discard-dialog')).toBeTruthy();
      expect(onBack).not.toHaveBeenCalled();
      // While the discard dialog is open, the screen unregisters its BackHandler so only the dialog owns back.
      expect(backListener).toBeNull();

      // Cancel keeps typed text and re-arms Android back guard.
      await fireEvent.press(getByText('Cancel'));
      expect(queryByTestId('education-form-discard-dialog')).toBeNull();
      expect(getByTestId('course-name-input').props.value).toBe(
        'Chemistry 101'
      );
      expect(backListener).not.toBeNull();

      // Android hardware back opens the discard dialog.
      await act(async () => {
        expect(backListener?.()).toBe(true);
      });
      expect(getByTestId('education-form-discard-dialog')).toBeTruthy();
      expect(onBack).not.toHaveBeenCalled();

      // Confirming Discard leaves.
      await fireEvent.press(getByText('Discard'));
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      addListenerSpy.mockRestore();
    }
  });
});
