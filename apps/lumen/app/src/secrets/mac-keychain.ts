import { createHash } from 'node:crypto';
import { dlopen, type Pointer, ptr } from 'bun:ffi';
import { checkedWorker, workerEnvironment } from '../desktop/verified';
import { standalone } from '../standalone';
import { keychains } from './keychain-access';
import { QuietKeychain } from './quiet-keychain';
import { keychainMode } from './store-errors';

/** Lumen starts itself with this command to show macOS's own window that unlocks the keychain. */
export const UNLOCK_COMMAND = 'keychain-unlock';

/** What Lumen asks macOS about its keychain windows, its lock and its own signature. None of it holds a key. */
export interface MacKeychain {
  /** Names what this program is signed as. The same in every build of one signer, and in no other program. */
  readonly identity: string;
  /** Lets macOS show keychain windows for this process, or not. False when macOS does not confirm it. */
  windows(on: boolean): boolean;
  /** Whether the keychain is locked, or null when that cannot be told. Shows no window. */
  locked(): boolean | null;
  /** Shows macOS's window that unlocks the keychain, and waits for the answer. */
  unlock(): Promise<boolean>;
}

const SECURITY = '/System/Library/Frameworks/Security.framework/Security';
const FOUNDATION = '/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation';
const UTF8 = 0x08000100;
/** Reads the signature without checking every page of the program again. macOS did that when it started. */
const SIGNATURE_ONLY = 6;
const UNLOCKED = 1;
/** As long as a person's own request waits for them. */
const UNLOCK_SECONDS = 150;

/**
 * Developer ID, Apple Development or Mac distribution: the signers for which macOS keeps one
 * identity across builds. An ad-hoc signature has none, so each of its builds is another program.
 */
const FIXED_SIGNER = [['6.2.6', '6.1.13'], ['6.2.1', '6.1.12'], ['6.2.1', '6.1.7']].map(([issuer, leaf]) =>
  `(anchor apple generic and certificate 1[field.1.2.840.113635.100.${issuer}] exists and certificate leaf[field.1.2.840.113635.100.${leaf}] exists)`).join(' or ');

/** An address macOS writes into. */
function out() {
  const cell = new BigUint64Array(1);
  return { at: ptr(cell), value: () => Number(cell[0]) as Pointer };
}

/** The designated requirement of the running program as a SHA-256, or null without a fixed signer. Reads no keychain. */
export function signingIdentity(): string | null {
  const { symbols: cf } = dlopen(FOUNDATION, {
    CFStringCreateWithCString: { args: ['ptr', 'ptr', 'u32'], returns: 'ptr' },
    CFStringGetCString: { args: ['ptr', 'ptr', 'i64', 'u32'], returns: 'u8' },
    CFRelease: { args: ['ptr'], returns: 'void' },
  });
  const { symbols: code } = dlopen(SECURITY, {
    SecCodeCopySelf: { args: ['u32', 'ptr'], returns: 'i32' },
    SecCodeCopyStaticCode: { args: ['ptr', 'u32', 'ptr'], returns: 'i32' },
    SecRequirementCreateWithString: { args: ['ptr', 'u32', 'ptr'], returns: 'i32' },
    SecStaticCodeCheckValidity: { args: ['ptr', 'u32', 'ptr'], returns: 'i32' },
    SecCodeCopyDesignatedRequirement: { args: ['ptr', 'u32', 'ptr'], returns: 'i32' },
    SecRequirementCopyString: { args: ['ptr', 'u32', 'ptr'], returns: 'i32' },
  });
  const held: Pointer[] = [];
  /** What a call hands over, released at the end. Null when it failed. */
  const taken = (call: (at: Pointer) => number) => {
    const cell = out();
    if (call(cell.at) !== 0 || !cell.value()) return null;
    held.push(cell.value());
    return cell.value();
  };
  try {
    const self = taken((at) => code.SecCodeCopySelf(0, at));
    const program = self && taken((at) => code.SecCodeCopyStaticCode(self, 0, at));
    const text = cf.CFStringCreateWithCString(null, ptr(Buffer.from(`${FIXED_SIGNER}\0`)), UTF8) as Pointer | null;
    if (text) held.push(text);
    const fixed = text && taken((at) => code.SecRequirementCreateWithString(text, 0, at));
    if (!program || !fixed || code.SecStaticCodeCheckValidity(program, SIGNATURE_ONLY, fixed) !== 0) return null;
    const own = taken((at) => code.SecCodeCopyDesignatedRequirement(program, 0, at));
    const words = own && taken((at) => code.SecRequirementCopyString(own, 0, at));
    const buffer = Buffer.alloc(8_192);
    if (!words || !cf.CFStringGetCString(words, ptr(buffer), buffer.length, UTF8)) return null;
    const requirement = buffer.toString('utf8', 0, buffer.indexOf(0));
    return requirement ? createHash('sha256').update(requirement).digest('hex') : null;
  } finally {
    for (const item of held) cf.CFRelease(item);
  }
}

const windowCalls = () => dlopen(SECURITY, {
  SecKeychainSetUserInteractionAllowed: { args: ['u8'], returns: 'i32' },
  SecKeychainGetUserInteractionAllowed: { args: ['ptr'], returns: 'i32' },
  SecKeychainGetStatus: { args: ['ptr', 'ptr'], returns: 'i32' },
}).symbols;

/** Reads and changes only this process's own setting, never a keychain. */
export function keychainWindows(on: boolean, calls = windowCalls()) {
  const now = new Uint8Array(1);
  return calls.SecKeychainSetUserInteractionAllowed(on ? 1 : 0) === 0
    && calls.SecKeychainGetUserInteractionAllowed(ptr(now)) === 0 && (now[0] !== 0) === on;
}

function macKeychain(identity: string): MacKeychain {
  const calls = windowCalls();
  return {
    identity,
    windows: (on) => keychainWindows(on, calls),
    locked() {
      const status = new Uint32Array(1);
      return calls.SecKeychainGetStatus(null, ptr(status)) === 0 ? (status[0]! & UNLOCKED) === 0 : null;
    },
    unlock: async () => workerEnvironment()
      ? (await (await checkedWorker('unlock', Buffer.from('unlock\n'))).exited) === 0
      : (await Bun.spawn([process.execPath, UNLOCK_COMMAND], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }).exited) === 0,
  };
}

/**
 * The whole work of `UNLOCK_COMMAND`: macOS's own window. It reads no key and tells only whether the keychain is open
 * now. The system ends this process after a while, since the call itself waits for an answer without an end.
 */
export function unlockKeychain() {
  dlopen('/usr/lib/libSystem.B.dylib', { alarm: { args: ['u32'], returns: 'u32' } }).symbols.alarm(UNLOCK_SECONDS);
  const { symbols } = dlopen(SECURITY, { SecKeychainUnlock: { args: ['ptr', 'u32', 'ptr', 'u8'], returns: 'i32' } });
  return symbols.SecKeychainUnlock(null, 0, null, 0) === 0;
}

/**
 * Called once by the running service, before it opens any data: from then on every key goes through `QuietKeychain`.
 * Only for a compiled Lumen with a fixed signature. Everything else keeps the plain keychain, where only a person's
 * request reads a key.
 */
export function useQuietKeychain() {
  if (!standalone || process.platform !== 'darwin' || keychainMode() === 'off') return;
  try {
    const identity = signingIdentity();
    if (!identity) return;
    const quiet = new QuietKeychain(keychains.system(), macKeychain(identity));
    keychains.system = () => quiet;
  } catch {
    // A macOS without one of these calls: background work waits for a person, as in any other build.
  }
}
