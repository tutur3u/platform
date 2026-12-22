// Child process: waits for a lock that can never be taken, with a short real bound,
// and prints the error code it ends with.
import { FileSecretStore } from '../../src/secrets/file-store';

const [home, waitMs] = process.argv.slice(2) as [string, string];
try {
  new FileSecretStore(home, { waitMs: Number(waitMs) }).update(() => ({}));
  console.log('no error');
} catch (error) {
  console.log((error as { code?: string }).code);
}
