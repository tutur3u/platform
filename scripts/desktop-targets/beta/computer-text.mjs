import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

function dropNote(file, id, { read, write }) {
  const parts = read(file).split(/(?=\n  \{\n    id: ')/u);
  const found = parts.findIndex((part) =>
    part.startsWith(`\n  {\n    id: '${id}',`)
  );
  assert.ok(found > 0, 'Missing note ' + id);
  const end = parts[found].indexOf('\n  },');
  assert.ok(end > 0, 'Unknown form of the note ' + id);
  parts[found] = parts[found].slice(end + '\n  },'.length);
  write(file, parts.join(''));
}

// Limit substitutions to display text. The on-disk folder, key header,
// protocol names and validation of OS metadata must keep their spelling.
export function computerText(root, system, { read, write, edit }) {
  const texts = 'pages/src/ui/app/texts';
  edit(
    texts + '/chat.ts',
    [
      'Chat needs an AI model on this Mac',
      'Chat needs an AI model on this computer',
    ],
    [
      'Trò chuyện cần một mô hình AI trên máy Mac này',
      'Trò chuyện cần một mô hình AI trên máy tính này',
    ],
    [
      'Get Ollama, a free app from another company. It needs macOS 14 or newer.',
      'Get Ollama, a free app from another company.',
    ],
    [
      'Tải Ollama, một ứng dụng miễn phí của công ty khác. Ứng dụng này cần macOS 14 trở lên.',
      'Tải Ollama, một ứng dụng miễn phí của công ty khác.',
    ],
    [
      'In Ollama, download the model qwen3.5:4b (about 3.3 GB). We recommend a Mac with at least 16 GB of memory.',
      'In Ollama, download the model qwen3.5:4b (about 3.3 GB). We recommend a computer with at least 16 GB of memory.',
    ],
    [
      'Trong Ollama, tải mô hình qwen3.5:4b (khoảng 3,3 GB). Chúng tôi khuyên dùng máy Mac có bộ nhớ từ 16 GB trở lên.',
      'Trong Ollama, tải mô hình qwen3.5:4b (khoảng 3,3 GB). Chúng tôi khuyên dùng máy tính có bộ nhớ từ 16 GB trở lên.',
    ]
  );
  edit(
    'src/shared/news/earlier.ts',
    [
      'The Dock shows the app icon you chose.',
      'The app icon displays correctly.',
    ],
    [
      'Dock hiện đúng biểu tượng ứng dụng bạn đã chọn.',
      'Biểu tượng ứng dụng hiển thị đúng.',
    ]
  );
  // Earlier notes about the Dock and about converting HEIC photos, which only
  // macOS does.
  for (const id of ['dock-icon-after-update', 'vision-board-heic'])
    dropNote('src/shared/news/earlier.ts', id, { read, write });
  for (const file of [
    'src/shared/news/earlier.ts',
    'src/shared/news/changes.ts',
  ])
    assert.doesNotMatch(read(file), /\bDock\b/u, file);
  const choices = texts + '/choices.ts';
  const shortcut = "'choices.value.cmd-enter': '⌘ Enter'";
  const source = read(choices);
  assert.equal(
    source.split(shortcut).length,
    3,
    'Expected both task shortcut labels'
  );
  write(
    choices,
    source.replaceAll(shortcut, "'choices.value.cmd-enter': 'Ctrl+Enter'")
  );
  const files = [
    ...readdirSync(join(root, texts), { recursive: true })
      .filter((name) => /\.tsx?$/u.test(name))
      .map((name) => join(texts, name)),
    'pages/src/ui/routes/habits/words.ts',
    'pages/src/ui/app/settings/news-added.ts',
    'pages/src/ui/app/settings/engine-page.tsx',
    'src/main/pages/press-question.ts',
    'src/main/ai-models/words.ts',
    'src/main/chat/words.ts',
    'src/main/key-window/key-page.ts',
    'src/main/val/confirm.ts',
    'src/main/val/key-entry.ts',
    'src/main/strings.ts',
    'src/main/lock/text.ts',
    'src/shared/apps/words.ts',
    'src/shared/updates-text.ts',
    'src/shared/news/earlier.ts',
    'src/shared/news/changes.ts',
    'src/page/text.ts',
  ];
  for (const file of files) {
    const original = read(file);
    const result = original
      .replaceAll(
        ' If macOS says that *Tuturuuu* wants to use the key, choose *Always Allow*.',
        ''
      )
      .replaceAll(
        ' Nếu macOS báo rằng *Tuturuuu* muốn dùng khóa, hãy chọn *Luôn cho phép*.',
        ''
      )
      .replaceAll('this Mac account', 'this account on the computer')
      .replaceAll('your Mac account', 'your account on this computer')
      .replaceAll(
        'tài khoản Mac của bạn',
        'tài khoản của bạn trên máy tính này'
      )
      .replaceAll('your Mac password', 'your account password')
      .replaceAll('mật khẩu máy Mac', 'mật khẩu tài khoản')
      .replaceAll('your Mac', 'your computer')
      .replaceAll('this Mac', 'this computer')
      .replaceAll('This Mac', 'This computer')
      .replaceAll('máy Mac', 'máy tính')
      .replaceAll('Máy Mac', 'Máy tính')
      .replaceAll('được macOS Keychain bảo vệ', 'được hệ điều hành bảo vệ')
      .replaceAll('kiểm tra macOS Keychain', 'kiểm tra kho khóa')
      .replaceAll('dùng được macOS Keychain', 'dùng được kho khóa')
      .replaceAll(
        'protected by macOS Keychain',
        'protected by the operating system'
      )
      .replaceAll('Check macOS Keychain', 'Check the key store')
      .replaceAll(
        'macOS Keychain is unavailable',
        'The key store is unavailable'
      )
      .replaceAll('macOS', system)
      .replaceAll('⌘K', 'Ctrl+K');
    if (result !== original) write(file, result);
    assert.doesNotMatch(read(file), /\b(?:Mac|Macs|macOS)\b/u, file);
  }
  // Recovery instructions name the actual folder on disk.
  assert.doesNotMatch(
    read('src/main/this-mac/message-text.ts').replaceAll('*This Mac*', ''),
    /\b(?:Mac|Macs|macOS)\b/u
  );
}
