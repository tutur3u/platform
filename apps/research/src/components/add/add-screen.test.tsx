// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PARAMS, renderScreen } from '../screen-harness';
import { AddScreen } from './add-screen';

afterEach(cleanup);

describe('Add data screen', () => {
  it('keeps and flags an unknown type and shows live progress', async () => {
    let now = 0;
    renderScreen(<AddScreen params={PARAMS} />, { now: () => now });
    const input = await screen.findByLabelText('Choose files', {
      selector: 'input',
    });
    expect(input.getAttribute('type')).toBe('file');
    fireEvent.change(input, {
      target: {
        files: [
          new File(['%PDF'], 'case_file.pdf', { type: 'application/pdf' }),
          new File(['x'], 'legacy.dat', { type: '' }),
        ],
      },
    });
    expect(await screen.findByText('legacy.dat')).toBeTruthy();
    expect(screen.getByText("Kept, can't read yet")).toBeTruthy();
    expect(screen.getByText('0 of 2 done')).toBeTruthy();
    now = 10_000;
    await waitFor(() => expect(screen.getByText('2 of 2 done')).toBeTruthy(), {
      timeout: 3_000,
    });
  });

  it('names where data stays and who reads it, linking Settings', async () => {
    renderScreen(<AddScreen params={PARAMS} />);
    expect(
      await screen.findByText('Stays inside the Cloudflare test space')
    ).toBeTruthy();
    expect(
      screen.getByText('Read by open models hosted by DeepInfra.')
    ).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'Change where data may go in Settings.' })
        .getAttribute('href')
    ).toBe('/en/personal/lumen/settings');
  });

  it('offers the ttr CLI and sample generation', async () => {
    renderScreen(<AddScreen params={PARAMS} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Use ttr CLI' }));
    expect(
      screen.getByText('ttr research ingest <folder> --project lumen')
    ).toBeTruthy();
    fireEvent.mouseDown(
      screen.getByRole('radio', { name: 'Generate sample data' })
    );
    fireEvent.click(
      screen.getByRole('radio', { name: 'Generate sample data' })
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          'ttr research generate --scenario compliance-finance --size 300'
        )
      ).toBeTruthy()
    );
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    expect(await screen.findByText('legacy_core_export.dat')).toBeTruthy();
  });

  it('refuses a batch over the limit and points to the CLI', async () => {
    renderScreen(<AddScreen params={PARAMS} />);
    const files = Array.from(
      { length: 201 },
      (_, index) => new File(['x'], `f${index}.txt`)
    );
    fireEvent.change(
      await screen.findByLabelText('Choose files', { selector: 'input' }),
      {
        target: { files },
      }
    );
    expect(
      await screen.findByText(
        'Add up to 200 files at a time. For bigger folders, use the ttr CLI.'
      )
    ).toBeTruthy();
  });

  it('keeps each source alert on its own tab', async () => {
    const { ports } = renderScreen(<AddScreen params={PARAMS} />);
    const tooMany =
      'Add up to 200 files at a time. For bigger folders, use the ttr CLI.';
    const files = Array.from(
      { length: 201 },
      (_, index) => new File(['x'], `f${index}.txt`)
    );
    fireEvent.change(
      await screen.findByLabelText('Choose files', { selector: 'input' }),
      { target: { files } }
    );
    expect(await screen.findByText(tooMany)).toBeTruthy();
    const tab = (name: string) => {
      fireEvent.mouseDown(screen.getByRole('radio', { name }));
      fireEvent.click(screen.getByRole('radio', { name }));
    };
    tab('Generate sample data');
    await screen.findByRole('button', { name: 'Generate' });
    expect(screen.queryByText(tooMany)).toBeNull();
    ports.ingest.generateSample = async () => {
      throw new Error('offline');
    };
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    const failed = 'The files could not be added. Try again.';
    expect(await screen.findByText(failed)).toBeTruthy();
    tab('Upload files');
    expect(await screen.findByText(tooMany)).toBeTruthy();
    expect(screen.queryByText(failed)).toBeNull();
  });
});
