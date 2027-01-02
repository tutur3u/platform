/** Finds and uses what is on the emulator's screen through uiautomator. */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const SELECT_TO_SPEAK =
  'com.google.android.marvin.talkback/com.google.android.accessibility.selecttospeak.SelectToSpeakService';

export function parseBounds(bounds) {
  const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/u.exec(bounds);
  if (!match) return null;
  const [left, top, right, bottom] = match.slice(1).map(Number);
  if (right <= left || bottom <= top) return null;
  return {
    x: Math.round((left + right) / 2),
    y: Math.round((top + bottom) / 2),
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (text) =>
  text
    .replace(/&#(\d+);/gu, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&(amp|lt|gt|quot|apos);/gu, (_, name) => ENTITIES[name]);

export function parseNodes(xml) {
  const nodes = [];
  for (const [tag] of xml.matchAll(/<node\b[^>]*>/gu)) {
    const read = (name) =>
      unescape(new RegExp(` ${name}="([^"]*)"`, 'u').exec(tag)?.[1] ?? '');
    const place = parseBounds(read('bounds'));
    if (!place) continue;
    nodes.push({
      ...place,
      id: read('resource-id').replace(/^.*:id\//u, ''),
      label: read('content-desc') || read('text'),
      kind: read('class'),
      app: read('package'),
    });
  }
  return nodes;
}

export const byId = (id) => (node) => node.id === id;
/** A list row's label starts with its title and continues on new lines. */
export const byTitle = (title) => (node) =>
  node.label.split('\n')[0].trim() === title;
export const byText = (text) => (node) => node.label.includes(text);
export const isTextField = (node) => node.kind.endsWith('EditText');
/** Text shown on a page, not the same text still open in an editor. */
export const isShown = (text) => (node) =>
  !isTextField(node) && byText(text)(node);

export class Screen {
  constructor({ device, app, evidence }) {
    Object.assign(this, { device, app, evidence });
    Object.assign(this, { count: 0, empty: 0, nodes: [], problem: '' });
  }

  /**
   * Flutter describes its screen only while an accessibility client such as
   * uiautomator is connected, so the first reading can come back empty.
   */
  read() {
    this.problem = '';
    try {
      this.problem = this.device.shell(
        'rm -f /data/local/tmp/ui.xml; uiautomator dump /data/local/tmp/ui.xml 2>&1',
        { timeout: 30_000 }
      );
      this.xml = this.device.shell('cat /data/local/tmp/ui.xml');
      this.nodes = parseNodes(this.xml).filter((n) => n.app === this.app);
      this.problem = '';
    } catch {
      // The screen is still moving. The caller reads it again.
      this.nodes = [];
    }
    return this.nodes;
  }

  /**
   * An accessibility service that stays on keeps Flutter's description of the
   * screen between readings. Select to Speak adds only a small button.
   */
  keepDescriptions() {
    console.log(
      `Empty screen readings (${this.problem.trim()}); keep them on.`
    );
    this.device
      .shell(`settings put secure enabled_accessibility_services ${SELECT_TO_SPEAK}
settings put secure accessibility_enabled 1`);
  }

  /** Waits for a node, scrolling down when asked. */
  async find(what, match, { seconds = 60, scroll = false } = {}) {
    const end = Date.now() + seconds * 1000;
    for (let attempt = 1; ; attempt += 1) {
      const node = this.read().find(match);
      if (node) return node;
      this.empty = this.nodes.length > 0 ? 0 : this.empty + 1;
      if (this.empty === 8) this.keepDescriptions();
      if (Date.now() > end) break;
      if (scroll && this.nodes.length > 0 && attempt % 2 === 0) {
        this.device.shell('input swipe 540 1200 540 600 400');
      }
      await sleep(1000);
    }
    this.save(`not-found-${what}`);
    const seen = this.nodes.map((n) => n.id || n.label).filter(Boolean);
    const apps = parseNodes(this.xml ?? '').map((n) => n.app);
    console.log(
      `Last reading: ${this.problem.trim() || 'complete'}; apps: ${[...new Set(apps)]}`
    );
    throw new Error(
      `"${what}" did not appear within ${seconds} s. On screen: ${JSON.stringify(seen).slice(0, 1500)}`
    );
  }

  async tap(what, match, options) {
    const node = await this.find(what, match, options);
    this.device.shell(`input tap ${node.x} ${node.y}`);
    await sleep(1000);
  }

  async requireNoWarning(name, expectedId, seconds) {
    await this.find(name, byId(expectedId), { seconds });
    // Keep the same successful reading for the assertion and its evidence.
    writeFileSync(path.join(this.evidence, name + '-screen.xml'), this.xml);
    this.save(name);
    if (this.nodes.some(byId('keptDataNotice'))) {
      throw new Error(`${name}: unexpected uninstall warning`);
    }
  }

  save(name) {
    this.count += 1;
    const base = path.join(
      this.evidence,
      `${String(this.count).padStart(2, '0')}-${name.replace(/[^\w-]+/gu, '-')}`
    );
    try {
      writeFileSync(`${base}.png`, this.device.screenshot());
      if (this.xml) writeFileSync(`${base}.xml`, this.xml);
    } catch (error) {
      console.log(`No screenshot for ${name}: ${error.message}`);
    }
  }
}
