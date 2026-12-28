import { spawn } from 'node:child_process';
import { DATABASE_MISSING_EXIT } from '../db/missing';
import { disposable, frames, LaunchGate, output } from './verified';

export function verifiedGuardian() {
  const env = disposable();
  let child: ReturnType<typeof spawn> | undefined;
  let closing = false;
  const signal = (name: NodeJS.Signals) => {
    if (!child?.pid) return;
    try { process.kill(-child.pid, name); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  };
  function stop() {
    if (closing) return;
    closing = true;
    if (!child) process.exit(1);
    signal('SIGTERM');
    setTimeout(() => signal('SIGKILL'), 2500).unref();
  }
  const gate = new LaunchGate(output, stop);
  frames(process.stdin, reply => { if (!closing) gate.receive(reply); }, stop);
  process.once('SIGTERM', stop).once('SIGINT', stop);
  process.stdout.on('error', stop);
  gate.request('guardian', process.pid, () => {
    const service = spawn(process.execPath, ['verified-service'], {
      cwd: '/', detached: true, env, stdio: ['pipe', 'pipe', 'ignore'],
    });
    child = service;
    service.stdin.on('error', stop);
    service.once('error', () => process.exit(1));
    service.once('exit', code => {
      signal('SIGKILL');
      process.exit(code === DATABASE_MISSING_EXIT ? code : closing && code === 0 ? 0 : 1);
    });
    let state: 'start' | 'checking' | 'ready' = 'start';
    frames(service.stdout, request => {
      if (closing) return;
      const { kind, pid, nonce } = request;
      if (Object.keys(request).length !== 3 || typeof nonce !== 'string' || !/^[a-f0-9]{64}$/.test(nonce) ||
          typeof pid !== 'number' || (kind !== 'service' && kind !== 'document' && kind !== 'unlock')) return stop();
      if (kind === 'service') {
        if (state !== 'start' || pid !== service.pid) return stop();
        state = 'checking';
      } else if (state !== 'ready') return stop();
      gate.request(kind, pid, profile => {
        if (closing || service.exitCode !== null || service.signalCode !== null) return stop();
        if (kind === 'service') state = 'ready';
        service.stdin.write(JSON.stringify({ kind, pid, nonce, profile }) + '\n');
      });
    }, stop);
  });
}
