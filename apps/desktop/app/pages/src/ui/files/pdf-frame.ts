import { PDF_WORKER } from './pdf-limits';

/** The empty page the worker lives in. The server sends it with rules that make a browser give it a process of its own. */
export const PDF_FRAME = '/assets/pdf-frame.html';
/** All that runs in it: it starts the worker with the code it is given and passes on what is said. The server allows these exact words and nothing else. */
export const FRAME_CODE = `let worker;onmessage=({source,data})=>{if(source!==parent)return;if(data==='ping')return parent.postMessage('pong','*');if(data==='work'){const end=performance.now()+80;while(performance.now()<end);return parent.postMessage('worked','*')}if(worker)return worker.postMessage(data,data.request?.bytes?[data.request.bytes]:[]);worker=new Worker(URL.createObjectURL(new Blob([data],{type:'text/javascript'})));worker.onmessage=({data})=>parent.postMessage(data,'*',data.value?.picture?[data.value.picture]:[]);worker.onerror=()=>parent.postMessage('broke','*')};parent.postMessage('ready','*')`;
export const FRAME_HTML = `<!doctype html><meta charset="utf-8"><title>PDF</title><script>${FRAME_CODE}</script>`;

/** The part of a worker the reader uses. */
export interface PdfWorker {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  /** Its process is gone, which a file that takes too much memory can do. */
  onlost?: () => void;
  /** Until then it does not begin, because an earlier one still holds memory. */
  readonly free?: Promise<void>;
  postMessage(message: unknown): void;
  terminate(): void;
}

/** In MB. `apart`: of the process that only reads the PDF, else of the whole window. `left`: what earlier ones still hold. `most` depends on the memory of the Mac. */
export interface Taken { used: number; left: number; most: number; apart: boolean }
/** Present only in the desktop app. */
export function windowMemory() {
  const bridge = typeof window === 'undefined' ? undefined : (window as Window & { lumenWindow?: { memory?: () => Promise<Taken | undefined> } }).lumenWindow;
  return bridge?.memory;
}

/** MB an earlier reader may still hold when a new one starts. An ordinary one takes less than half of it. */
const HELD = 500;
/**
 * A new frame gets the process of the last one while that still runs, with all it took. After a heavy file it can be busy for
 * ten seconds and more, and the next file would be stopped for what it did not take.
 */
export async function untilFree(memory = windowMemory(), every = 250, tries = 60) {
  for (let i = 0; memory && i < tries; i += 1) {
    const now = await memory().catch(() => undefined);
    if (!now || now.left + (now.apart ? now.used : 0) <= HELD) return;
    await new Promise((done) => setTimeout(done, every));
  }
}

/** Tries, because the page can be busy with something of its own just then. */
const TRIES = 4;
/** Less than the frame works at a stretch, in ms. */
const STOOD_STILL = 60;
/**
 * Whether this browser runs such a frame apart from the page. The frame works for a moment. In a browser that keeps both
 * together, the page stands still meanwhile, and a heavy or hostile file could take all of Lumen along. Undefined when the frame never came.
 */
export function framesApart(most = 10_000): Promise<boolean | undefined> {
  const frame = document.createElement('iframe');
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve) => {
    let tries = 0;
    let last = 0;
    let still = 0;
    const end = (apart: boolean | undefined) => {
      clearTimeout(timer);
      window.removeEventListener('message', hear);
      port1.close();
      frame.remove();
      resolve(apart);
    };
    const timer = setTimeout(() => end(undefined), most);
    const beat = () => { const now = performance.now(); still = Math.max(still, now - last); last = now; };
    port1.onmessage = () => { beat(); port2.postMessage(0); };
    const work = () => { tries += 1; still = 0; last = performance.now(); frame.contentWindow?.postMessage('work', '*'); };
    const hear = ({ source, data }: MessageEvent) => {
      if (source !== frame.contentWindow) return;
      if (data === 'ready') { port2.postMessage(0); work(); }
      if (data !== 'worked') return;
      beat();
      if (still < STOOD_STILL) end(true);
      else if (tries >= TRIES) end(false);
      else work();
    };
    window.addEventListener('message', hear);
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.hidden = true;
    frame.src = PDF_FRAME;
    document.body.append(frame);
  });
}
let known: Promise<boolean | undefined> | undefined;
/** Asked once for each page, when the first PDF is opened. The desktop app is known to do it, and watches the memory besides. */
export async function drawsPdf(test = framesApart) {
  if (windowMemory()) return true;
  const apart = await (known ??= test());
  if (apart === undefined) known = undefined;
  return apart === true;
}

/** Often enough to notice within a few seconds that nobody answers. */
const PULSE = 2_000;

/**
 * The worker that reads a PDF, inside a hidden frame that belongs to nobody. A browser that keeps such frames apart ends only
 * their process when a file takes too much memory, and Lumen's own page goes on. Taking the frame away gives all of it back.
 */
export class FramedWorker implements PdfWorker {
  onmessage: PdfWorker['onmessage'] = null;
  onerror: PdfWorker['onerror'] = null;
  onlost?: () => void;
  private readonly frame = document.createElement('iframe');
  /** What was said before the worker was there. */
  private early?: unknown[] = [];
  private pulse?: ReturnType<typeof setInterval>;
  private missed = 0;

  constructor(private readonly code: () => Promise<string> = async () => (await fetch(PDF_WORKER)).text(), private readonly every = PULSE, readonly free: Promise<void> | undefined = windowMemory() && untilFree()) {
    this.frame.setAttribute('sandbox', 'allow-scripts');
    this.frame.hidden = true;
    this.frame.src = PDF_FRAME;
    window.addEventListener('message', this.hear);
    if (free) void free.then(() => { if (this.early) document.body.append(this.frame); });
    else document.body.append(this.frame);
  }

  private readonly hear = (event: MessageEvent) => {
    if (event.source !== this.frame.contentWindow) return;
    this.missed = 0;
    if (event.data === 'pong') return;
    if (event.data === 'broke') this.onerror?.(new ErrorEvent('error'));
    else if (event.data === 'ready') void this.begin();
    else this.onmessage?.(event);
  };

  private async begin() {
    try {
      const code = await this.code();
      const { early } = this;
      // Taken away while the code was read.
      if (!early) return;
      this.say(code);
      this.early = undefined;
      for (const message of early) this.say(message);
      this.pulse ??= setInterval(() => {
        if ((this.missed += 1) > 2) { clearInterval(this.pulse); this.onlost?.(); } else this.say('ping');
      }, this.every);
    } catch { this.onerror?.(new ErrorEvent('error')); }
  }

  /** The frame has no origin that could be named. Nobody but Lumen can put anything into it. */
  private say(message: unknown) { this.frame.contentWindow?.postMessage(message, '*'); }

  postMessage(message: unknown) { if (this.early) this.early.push(message); else this.say(message); }

  terminate() {
    clearInterval(this.pulse);
    window.removeEventListener('message', this.hear);
    this.early = undefined;
    this.frame.remove();
  }
}
