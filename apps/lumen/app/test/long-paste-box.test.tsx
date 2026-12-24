import { expect, test } from 'bun:test';
import { useRef, useState } from 'react';
import type { ChatFile } from '../src/ui/chat-files';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage();

test('the box takes a long paste or drop as a file, keeps its words, undoes it, and never cuts', async () => {
  const [{ createRoot }, query, { ChatInput }, { I18nProvider }] = await Promise.all([import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/chat-input'), import('../src/ui/i18n')]);
  let now: { value: string; files: ChatFile[] } = { value: '', files: [] };
  let write!: (value: string) => void;
  function Box() {
    const ref = useRef<HTMLTextAreaElement>(null);
    const [value, setValue] = useState('My question');
    const [files, setFiles] = useState<ChatFile[]>([]);
    now = { value, files };
    write = setValue;
    return <ChatInput ref={ref} formId="f" value={value} room={2_000} files={files} tags={[]} onTags={() => {}} followUp={false} onChange={setValue}
      onWrite={(text, next) => { setValue(text); setFiles(next); }} onFiles={() => {}} onNew={() => {}} onSend={() => {}} />;
  }
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={new query.QueryClient()}><Box /></query.QueryClientProvider></I18nProvider>);
  const send = (type: string, more: object) => {
    const event = Object.assign(new page.Event(type, { bubbles: true, cancelable: true }), more);
    const field = element.querySelector('textarea')!;
    Object.assign(field, { selectionStart: 0, selectionEnd: 0 });
    field.dispatchEvent(event as never);
    return event.defaultPrevented;
  };
  const data = (text: string) => ({ files: [], items: [], types: ['text/plain'], getData: (type: string) => type === 'text/html' ? '' : text });
  const key = (name: string, shiftKey = false) => send('keydown', { key: name, metaKey: true, ctrlKey: false, altKey: false, shiftKey });
  try {
    await eventually(() => Boolean(element.querySelector('textarea')));
    expect(element.querySelector('textarea')!.hasAttribute('maxlength')).toBe(false);
    // React takes this page for an old browser: it follows a field from its first focus and asks it for these two.
    Object.assign(element.querySelector('textarea')!, { attachEvent() {}, detachEvent() {} });
    send('focusin', {});
    expect(send('paste', { clipboardData: data('short') })).toBe(false);
    const long = `Offer for the oven\n${'It bakes. '.repeat(120_000)}`;
    expect(send('paste', { clipboardData: data(long) })).toBe(true);
    await eventually(() => now.files.length === 1);
    expect(now.value).toBe('My question');
    expect(now.files[0]!.name).toBe('Offer for the oven.txt');
    expect(await now.files[0]!.file!.text()).toBe(long);

    expect(send('drop', { dataTransfer: data(`Second text\n${long}`) })).toBe(true);
    await eventually(() => now.files.length === 2);
    expect(key('z')).toBe(true);
    await eventually(() => now.files.length === 1);
    expect(key('z', true)).toBe(true);
    await eventually(() => now.files.length === 2);
    expect(now.files[1]!.name).toBe('Second text.txt');

    // Written or dictated beyond the limit: it stays, the box says by how much, and one press makes it a file.
    write('y'.repeat(2_050));
    await eventually(() => element.textContent!.includes('Too long by 50 characters'));
    (element.querySelector('#f-over button') as unknown as HTMLButtonElement).dispatchEvent(new page.Event('click', { bubbles: true }) as never);
    await eventually(() => now.files.length === 3);
    expect(now.value).toBe('');
    expect(await now.files[2]!.file!.text()).toBe('y'.repeat(2_050));
    expect(key('z')).toBe(true);
    await eventually(() => now.value.length === 2_050 && now.files.length === 2);
  } finally {
    app.unmount();
    await rest(100);
  }
}, 30_000);
