type Run = (...given: never[]) => unknown;

/** The session of a page. It keeps what the app decides there, by its name. */
export class FakeRules {
  rules = new Map<string, Run>();
  setPermissionRequestHandler = (run: Run) => this.on('request', run);
  setPermissionCheckHandler = (run: Run) => this.on('check', run);
  webRequest = { onBeforeRequest: (run: Run) => this.on('leave', run) };
  on(name: string, run: Run): void {
    this.rules.set(name, run);
  }
}
