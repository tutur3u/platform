import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { DateField } from '../DateField';
import { SearchField } from '../SearchField';
import { Select } from '../Select';
import { TextArea } from '../TextArea';
import { TextField } from '../TextField';
import { ThemeProvider } from '../theme';

async function wrap(node: React.ReactElement) {
  return await render(<ThemeProvider reducedMotion>{node}</ThemeProvider>);
}

describe('input placeholder enforcement', () => {
  const originalError = console.error;
  beforeEach(() => {
    console.error = jest.fn();
  });
  afterEach(() => {
    console.error = originalError;
  });

  test.each(['', '   ', '\n\t'])(
    'TextField throws for empty or whitespace placeholder (%j)',
    async (placeholder) => {
      await expect(
        wrap(
          <TextField
            value=""
            onChangeText={jest.fn()}
            placeholder={placeholder}
          />
        )
      ).rejects.toThrow('TextField requires a non-empty placeholder string.');
    }
  );

  test.each(['', '   '])(
    'TextArea throws for empty or whitespace placeholder (%j)',
    async (placeholder) => {
      await expect(
        wrap(
          <TextArea
            value=""
            onChangeText={jest.fn()}
            placeholder={placeholder}
          />
        )
      ).rejects.toThrow('TextArea requires a non-empty placeholder string.');
    }
  );

  test.each(['', '   '])(
    'Select throws for empty or whitespace placeholder (%j)',
    async (placeholder) => {
      await expect(
        wrap(
          <Select
            value={null}
            options={[{ value: 'a', label: 'Alpha' }]}
            onChange={jest.fn()}
            placeholder={placeholder}
            closeLabel="Close"
          />
        )
      ).rejects.toThrow('Select requires a non-empty placeholder string.');
    }
  );

  test.each(['', '   '])(
    'SearchField throws for empty or whitespace placeholder (%j)',
    async (placeholder) => {
      await expect(
        wrap(
          <SearchField
            value=""
            onChangeText={jest.fn()}
            placeholder={placeholder}
            clearLabel="Clear search"
          />
        )
      ).rejects.toThrow('SearchField requires a non-empty placeholder string.');
    }
  );

  test.each(['', '   '])(
    'DateField throws for empty or whitespace placeholder (%j)',
    async (placeholder) => {
      await expect(
        wrap(
          <DateField
            value={null}
            onPress={jest.fn()}
            placeholder={placeholder}
          />
        )
      ).rejects.toThrow('DateField requires a non-empty placeholder string.');
    }
  );
});

describe('input interactions and accessibility', () => {
  test('TextField renders placeholder, announces error text, and emits exact text', async () => {
    const onChangeText = jest.fn();
    await wrap(
      <TextField
        label="Title"
        value=""
        errorText="Title is required"
        onChangeText={onChangeText}
        placeholder="Untitled task"
      />
    );
    const input = screen.getByLabelText('Title. Title is required');
    await fireEvent.changeText(input, 'Ship release');
    expect(onChangeText).toHaveBeenCalledWith('Ship release');
  });

  test('TextArea announces helper text and emits multiline text', async () => {
    const onChangeText = jest.fn();
    await wrap(
      <TextArea
        label="Description"
        value=""
        helperText="Optional notes"
        onChangeText={onChangeText}
        placeholder="Add description"
      />
    );
    const input = screen.getByLabelText('Description. Optional notes');
    await fireEvent.changeText(input, 'Line 1\nLine 2');
    expect(onChangeText).toHaveBeenCalledWith('Line 1\nLine 2');
  });

  test('Select announces error text, opens sheet, and emits exact option value', async () => {
    const onChange = jest.fn();
    await wrap(
      <Select
        label="Priority"
        value={null}
        errorText="Choose one"
        placeholder="Select priority"
        closeLabel="Close"
        options={[
          { value: 'low', label: 'Low' },
          { value: 'high', label: 'High' },
        ]}
        onChange={onChange}
      />
    );
    await fireEvent.press(screen.getByLabelText('Priority. Choose one'));
    await fireEvent.press(screen.getByText('High'));
    expect(onChange).toHaveBeenCalledWith('high');
  });

  test('SearchField clears value when clear button pressed', async () => {
    const onChangeText = jest.fn();
    const onClear = jest.fn();
    await wrap(
      <SearchField
        value="calendar"
        onChangeText={onChangeText}
        onClear={onClear}
        placeholder="Search apps"
        clearLabel="Clear search"
      />
    );
    await fireEvent.press(screen.getByLabelText('Clear search'));
    expect(onChangeText).toHaveBeenCalledWith('');
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  test('DateField announces error text, displays value, and calls onPress', async () => {
    const onPress = jest.fn();
    await wrap(
      <DateField
        label="End date"
        value="Dec 31, 2026"
        errorText="Must be after start"
        placeholder="Choose a date"
        onPress={onPress}
      />
    );
    await fireEvent.press(
      screen.getByLabelText('End date. Must be after start')
    );
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
