import { FramedWorker, type PdfWorker, windowMemory } from './pdf-frame';
import { PDF_LIMITS, type PdfAnswers, type PdfError, type PdfReply, type PdfRequest } from './pdf-limits';

export class PdfFailure extends Error {
  constructor(readonly reason: PdfError) { super(reason); }
}

type Waiting = { request: PdfRequest; resolve: (value: never) => void; reject: (error: Error) => void };
const keyOf = (request: PdfRequest) => request.op === 'open' ? 'open' : `${request.op}:${request.page}`;

/**
 * One open PDF. When one answer takes longer than the limit, or the worker breaks on it, only that answer fails: a new worker
 * opens the file again and goes on with the others. It is ended when it is closed, cannot open the file, or broke too often.
 */
export class PdfReader {
  private worker!: PdfWorker;
  /** In the order they were asked, which is the order they are answered. */
  private readonly waiting = new Map<number, Waiting>();
  private bytes?: ArrayBuffer;
  /** What broke a worker is not asked again. */
  private readonly bad = new Set<string>();
  private state: 'new' | 'open' | 'again' = 'new';
  private restarts = 0;
  private clock?: ReturnType<typeof setTimeout>;
  private next = 0;
  private ended?: PdfError;
  /** The least the window took while this worker was looked at, and that worker. */
  private before?: number;
  private weighing?: { worker: PdfWorker };
  /** A worker that has not begun, because an earlier one still holds memory. That time is not its own. */
  private held?: PdfWorker;
  /** Words of the file are missing, because it does not contain their font. */
  text = false;
  onText?: () => void;

  constructor(private readonly make: () => PdfWorker = () => new FramedWorker(), private readonly ms: number = PDF_LIMITS.ms, private readonly scale = windowMemory()) { this.start(); }

  private start() {
    const worker = this.worker = this.make();
    worker.onmessage = ({ data: { id, value, error, text } }: MessageEvent<PdfReply>) => {
      if (worker !== this.worker) return;
      if (text && !this.text) { this.text = true; this.onText?.(); }
      // The file is open again.
      if (!id) {
        if (error) return this.end(error);
        this.state = 'open';
      }
      const asked = this.waiting.get(id);
      this.waiting.delete(id);
      if (asked?.request.op === 'open' && !error) this.state = 'open';
      this.watch();
      if (error) asked?.reject(new PdfFailure(error));
      else asked?.resolve(value as never);
    };
    worker.onerror = () => { if (worker === this.worker) this.broke('damaged'); };
    worker.onlost = () => { if (worker === this.worker) this.broke('heavy'); };
    this.held = worker.free && worker;
    void worker.free?.then(() => {
      if (this.held !== worker || this.ended) return;
      this.held = undefined;
      this.watch();
    });
  }

  /** The time starts anew with every answer, as the worker takes one request after another. */
  private watch() {
    clearTimeout(this.clock);
    const works = !this.held && (this.waiting.size > 0 || this.state === 'again');
    if (works) this.clock = setTimeout(() => this.broke('heavy'), this.ms);
    if (works) this.weigh(); else this.weighing = undefined;
  }

  /**
   * Looks at the memory while the worker works: of its own process, or of the whole window when it has none. This does not depend on what takes it, and reaches a
   * worker that is too busy to say anything.
   */
  private weigh() {
    const { scale, worker } = this;
    if (!scale || this.weighing?.worker === worker) return;
    const mine = this.weighing = { worker };
    const next = () => scale().catch(() => undefined).then((now) => {
      if (this.weighing !== mine || this.worker !== worker || this.ended) return;
      // Nobody knew just now. That is no reason to look away.
      if (!now) { setTimeout(next, 100); return; }
      if (now.used > now.most) return this.broke('heavy');
      // The window holds more than this file, so there what it grows by counts too.
      if (!now.apart) {
        this.before = Math.min(this.before ?? now.used, now.used);
        if (now.used - this.before > PDF_LIMITS.window) return this.broke('heavy');
      }
      setTimeout(next, 100);
    });
    void next();
  }

  private broke(reason: PdfError) {
    const [first] = this.waiting;
    if (this.state !== 'open' || !first || !this.bytes || this.restarts >= PDF_LIMITS.restarts) return this.end(reason);
    const [id, { request, reject }] = first;
    this.restarts += 1;
    this.worker.terminate();
    this.waiting.delete(id);
    this.bad.add(keyOf(request));
    this.state = 'again';
    // macOS leaves the window what the last worker took, until something else needs it.
    this.before = undefined;
    this.start();
    this.worker.postMessage({ id: 0, request: { op: 'open', bytes: this.bytes } satisfies PdfRequest });
    for (const [id, { request }] of this.waiting) this.worker.postMessage({ id, request });
    this.watch();
    reject(new PdfFailure(reason));
  }

  private end(reason: PdfError) {
    this.ended ??= reason;
    this.worker.terminate();
    this.bytes = undefined;
    clearTimeout(this.clock);
    for (const { reject } of this.waiting.values()) reject(new PdfFailure(this.ended));
    this.waiting.clear();
  }

  private ask<Op extends PdfRequest['op']>(request: Extract<PdfRequest, { op: Op }>) {
    return new Promise<PdfAnswers[Op]>((resolve, reject) => {
      if (this.ended) return reject(new PdfFailure(this.ended));
      if (this.bad.has(keyOf(request))) return reject(new PdfFailure('heavy'));
      const id = this.next += 1;
      this.waiting.set(id, { request, resolve, reject });
      if (this.waiting.size === 1 && this.state !== 'again') this.watch();
      this.worker.postMessage({ id, request });
    });
  }

  /** The bytes stay here until it is closed, for a new worker. Each one gets a copy. */
  open(bytes: ArrayBuffer) { this.bytes = bytes; return this.ask({ op: 'open', bytes }); }
  draw(page: number, width: number) { return this.ask({ op: 'draw', page, width }); }
  find(page: number, query: string) { return this.ask({ op: 'find', page, query }).then(({ places }) => places); }
  close() { this.end('damaged'); }
}
