import { toast } from '@tuturuuu/ui/sonner';

/** How long the page waits for word whether an answer is being written, as long as the app does. */
const WORD_MS = 2_000;
/** The app finishes an answer first, and waits while nobody can tell. Without a word, a press on Restart would seem to do nothing. */
async function sayWhy(vi: boolean) {
  const writing = await Promise.race([window.lumenAnswering?.().catch(() => undefined), new Promise<undefined>((resolve) => setTimeout(resolve, WORD_MS))]);
  if (writing) toast(vi ? 'Lumen sẽ khởi động lại ngay khi viết xong câu trả lời.' : 'Lumen restarts as soon as your answer is written.');
  else if (writing === undefined) toast(vi ? 'Lumen chưa xác định được có câu trả lời nào đang viết dở hay không. Lumen sẽ đợi rồi mới khởi động lại.' : 'Lumen cannot tell yet whether an answer is being written, so it waits before it restarts.');
}

/** Installs the update that is ready. */
export function restart(bridge: { install(): Promise<boolean> }, vi: boolean) {
  const work = bridge.install();
  void sayWhy(vi);
  return work;
}
