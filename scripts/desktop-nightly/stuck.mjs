// A planted hang: nothing in this program can end it, and its helper neither.
// with-limits.mjs has to end it after three seconds, and to fail.
import { spawnSync } from 'node:child_process';

console.log('PART stuck 3');
spawnSync('/bin/sleep', ['600'], { stdio: 'ignore' });
console.log('PASS end');
