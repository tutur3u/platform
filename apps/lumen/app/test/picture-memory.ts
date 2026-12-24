// Runs apart, so that what this process has used is known: little at first, then more than the programs it starts may use.
import { run } from '../src/data/picture-run';

const limit = 100_000_000;
// Small when it starts, and full only a moment before its end.
const quick = (size: number) => run(['/usr/bin/perl', '-e', `my $much = 'x' x ${size}; print 'done'`], new Uint8Array(), undefined, { ms: 10_000, bytes: limit });
const small = await quick(1_000);
const large = [];
for (let time = 0; time < 3; time += 1) large.push(await quick(200_000_000));
const much = Buffer.alloc(150_000_000, 1);
const smallAfter = await quick(1_000);
const largeAfter = await quick(600_000_000);
console.log(`RESULT ${JSON.stringify({ limit, small, large, held: much.length, smallAfter, largeAfter })}`);
