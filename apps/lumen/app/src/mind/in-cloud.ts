import { dlopen, ptr } from 'bun:ffi';

/** Why a file, or a folder, was not read: opening it would make macOS fetch it from iCloud, which Lumen never does by itself. */
export const ONLY_CLOUD = 'mind_only_cloud';
export const FOLDER_ONLY_CLOUD = 'mind_cloud_folder';

/** SF_DATALESS in sys/stat.h: the system knows the name, size and time, and holds nothing of what is inside. */
const DATALESS = 0x40000000;
/** ATTR_CMN_FLAGS and FSOPT_NOFOLLOW in sys/attr.h. */
const [FLAGS, NO_FOLLOW] = [0x00040000, 1];

/** Asks the system for the flags of a file or folder. Neither is opened, and a link is not followed. Null when there is none, and on other systems. */
function flagsReader(): (path: string) => number | null {
  if (process.platform !== 'darwin') return () => null;
  const { symbols } = dlopen('/usr/lib/libSystem.B.dylib', { getattrlist: { args: ['ptr', 'ptr', 'ptr', 'usize', 'u32'], returns: 'i32' } });
  // struct attrlist: how many sets of attributes follow, which is always five, and what is asked for in the first.
  const asked = Buffer.alloc(24);
  asked.writeUInt16LE(5, 0);
  asked.writeUInt32LE(FLAGS, 4);
  // The answer: its own length, then the flags.
  const answer = Buffer.alloc(8);
  return (path) => {
    if (path.includes('\0')) return null;
    const name = Buffer.from(`${path}\0`);
    return symbols.getattrlist(ptr(name), ptr(asked), ptr(answer), answer.length, NO_FOLLOW) === 0 ? answer.readUInt32LE(4) : null;
  };
}

let reader: ReturnType<typeof flagsReader> | undefined;
export const flagsOf = (path: string) => (reader ??= flagsReader())(path);

export const cloud = {
  /** Whether a file or folder is only in iCloud. To be asked before it is opened or listed: both make macOS fetch it. */
  only: (path: string) => ((flagsOf(path) ?? 0) & DATALESS) !== 0,
};
