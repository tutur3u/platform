import { dlopen, ptr } from 'bun:ffi';

// Darwin's KERN_PROCARGS2 gives the executable path followed by NUL-separated
// arguments. ps joins arguments with spaces, which can make unrelated commands
// look like Lumen when a path or argument contains a space.
export function macProcessArgs(pid: number) {
  const lib = dlopen('/usr/lib/libSystem.B.dylib', {
    sysctl: { args: ['ptr', 'u32', 'ptr', 'ptr', 'ptr', 'usize'], returns: 'i32' },
  });
  try {
    const mib = new Int32Array([1, 49, pid]); // CTL_KERN, KERN_PROCARGS2, PID
    const size = new BigUint64Array(1);
    const read = (output: Buffer | null) => lib.symbols.sysctl(
      ptr(mib), mib.length, output ? ptr(output) : null, ptr(size), null, 0
    );
    if (read(null) !== 0 || !size[0] || size[0] < 5n) return null;
    const bytes = Buffer.alloc(Number(size[0]));
    if (read(bytes) !== 0) return null;

    const count = bytes.readInt32LE(0);
    let end = bytes.indexOf(0, 4);
    if (count < 1 || end < 5) return null;
    const executable = bytes.toString('utf8', 4, end);
    let offset = end + 1;
    while (bytes[offset] === 0) offset++;

    const args: string[] = [];
    // Read only argv. The bytes following it contain environment variables.
    while (args.length < count) {
      end = bytes.indexOf(0, offset);
      if (end < 0 || end >= Number(size[0])) return null;
      args.push(bytes.toString('utf8', offset, end));
      offset = end + 1;
    }
    return { executable, args };
  } finally {
    lib.close();
  }
}
