import assert from 'node:assert/strict';
import test from 'node:test';
import { seen } from './fake-electron.ts';
import { at, tick } from './window-help.ts';
import { withApps } from './window-apps-help.ts';

const shopAt = (name: string) => at(`/storefront/${name}`);

test('a named shop opens, also over another shop that is open', async (t) => {
  for (const person of ['anna', null])
    for (const from of [null, 'apps', 'drive', 'mac'] as const) {
      const what = `${person} from ${from}`;
      const out = await withApps(t, person);
      out.pages.has = (app) => app === 'storefront';
      const shops = () =>
        out
          .web()
          .filter((page) => !page.destroyed)
          .filter(({ url }) => url.includes('/storefront/'));
      const opened = async (name: string) => {
        assert.ok((await out.ask('openShop', { shop: name })).ok, what);
        const [page, ...others] = shops();
        assert.ok(page, what);
        assert.deepEqual([page.url, others.length], [shopAt(name), 0], what);
        await page.draw();
        await tick();
        assert.equal(out.front(), page, what);
        assert.equal(out.holds(out.pages), false, what);
        assert.equal(out.marked().active, 'storefront', what);
      };
      await opened('shop-a');
      if (from) out.press(from);
      await tick();
      if (from === 'drive' && person) {
        await out.web().at(-1)?.draw();
        await tick();
        assert.equal(out.marked().active, 'drive');
      }
      await opened('shop-b');
      // The bar leads to the page of this Mac. The shop stays as it was.
      out.press('storefront');
      await tick();
      assert.equal(out.pages.places.at(-1), '/storefront', what);
      assert.equal(shops()[0]?.url, shopAt('shop-b'), what);
    }
});

test('another shop asks first if the open one has unsaved text', async (t) => {
  t.after(() => {
    seen.answer = 1;
  });
  for (const from of [null, 'drive'] as const) {
    const out = await withApps(t, 'anna');
    await out.ask('openShop', { shop: 'shop-a' });
    const shop = out.page(1);
    assert.equal(shop.url, shopAt('shop-a'));
    await shop.draw();
    await tick();
    shop.unsaved = true;
    if (from) {
      out.press(from);
      await tick();
      await out.page(2).draw();
      await tick();
    }
    const before = seen.questions;
    seen.answer = 0;
    await out.ask('openShop', { shop: 'shop-b' });
    await tick();
    assert.equal(seen.questions, before + 1, `${from}`);
    assert.deepEqual([shop.url, shop.unsaved], [shopAt('shop-a'), true]);
    // It comes to the front with its next frame.
    await shop.draw();
    await tick();
    assert.equal(out.front(), shop);
    seen.answer = 1;
    await out.ask('openShop', { shop: 'shop-b' });
    await tick();
    assert.equal(shop.url, shopAt('shop-b'), `${from}`);
  }
});
