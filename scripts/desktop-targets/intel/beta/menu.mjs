import assert from 'node:assert/strict';

export function checkMenu(read, item, field) {
  assert.deepEqual(item, ['Go', 'Lumen']);
  assert.equal(field, '^Ask a question$');
  const strings = read('src/main/strings.ts').split('const vi:')[0];
  assert.equal(strings.match(/\bgo:\s*'([^']+)'/u)?.[1], item[0]);
  assert.equal(strings.match(/\blumen:\s*'([^']+)'/u)?.[1], item[1]);
  const menu = read('src/main/menu.ts');
  assert.match(
    menu,
    /label: text\.go,\s*submenu: \[[\s\S]*?label: text\.lumen,\s*enabled,\s*click: \(\) => actions\.open\('lumen'\)/u
  );
  assert.match(read('src/main/main.ts'), /lumen: null,/u);
  assert.match(
    read('src/main/window.ts'),
    /if \(app === 'lumen'\) \{[^}]*return toOwnPage\('\/chat'\)/u
  );
  assert.match(
    read('pages/src/ui/app/texts/chat.ts'),
    /'chat\.app\.ask': 'Ask a question'/u
  );
  assert(
    read('pages/src/ui/routes/chat/composer.tsx').includes(
      "aria-label={t('chat.app.ask')}"
    )
  );
  console.log('Prepared private chat menu and question field checked');
}
