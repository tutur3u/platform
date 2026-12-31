import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readRegularFileSync } from '../safe-fs.js';
import { compatible } from '../../apps/desktop/app/src/main/engine/contract.ts';

const limit = 16384;
const target = 'darwin-arm64';
function checked(bytes, record, pin) {
  if (
    !record ||
    typeof record !== 'object' ||
    Object.keys(record).sort().join() !==
      'commit,contract,sha256,size,target' ||
    record.target !== target ||
    pin.target !== target ||
    typeof record.commit !== 'string' ||
    !/^[a-f0-9]{40}$/u.test(record.commit) ||
    record.commit !== pin.commit ||
    !Number.isSafeInteger(record.size) ||
    record.size < 1 ||
    record.size !== pin.size ||
    bytes.length !== pin.size ||
    record.sha256 !== pin.sha256 ||
    createHash('sha256').update(bytes).digest('hex') !== pin.sha256 ||
    pin.lumenFormat !== '23' ||
    !compatible(record.contract)
  )
    throw new Error('Unexpected shared engine input');
  return bytes;
}

// Canonical JSON from the service build may be pretty-printed. Reject
// duplicates before framing the record and executable for encrypted transport.
function parse(text) {
  const record = JSON.parse(text);
  if (
    ![JSON.stringify(record), JSON.stringify(record, null, 2)].includes(
      text.trim()
    )
  )
    throw new Error('Ambiguous shared engine record');
  return record;
}
export function frameService(folder, pin) {
  const file = join(folder, 'lumen-' + target);
  const record = parse(
    readRegularFileSync(file + '.json', { encoding: 'utf8', maxBytes: limit })
  );
  const bytes = checked(
    readRegularFileSync(file, { maxBytes: pin.size }),
    record,
    pin
  );
  return Buffer.concat([Buffer.from(JSON.stringify(record) + '\n'), bytes]);
}

export function serviceBytes(frame, pin) {
  const end = frame.indexOf(10);
  if (end < 1 || end > limit) throw new Error('Missing shared engine record');
  const record = parse(
    new TextDecoder('utf-8', { fatal: true }).decode(frame.subarray(0, end))
  );
  return checked(frame.subarray(end + 1), record, pin);
}
