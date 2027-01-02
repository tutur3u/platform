/**
 * Signals a process and everything it started. Its group may have ended already. macOS then says EPERM until the end was
 * taken note of, and ESRCH afterwards. Neither is a fault: a guardian that stops over it would lose the number the service ended with.
 */
export function signalGroup(pid: number, signal: NodeJS.Signals) {
  try { process.kill(-pid, signal); } catch (error) {
    if (!['ESRCH', 'EPERM'].includes((error as NodeJS.ErrnoException).code!)) throw error;
  }
}
