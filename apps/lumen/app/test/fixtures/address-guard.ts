// Started from source and as a compiled program, as a bundler can change how a package is called.
import { publicAddress } from '../../src/net/public-address';

console.log(JSON.stringify(Object.fromEntries(['93.184.215.14', '2606:4700::1111', '10.0.0.1', '127.0.0.1', '::1', '::7f00:1', '::ffff:127.0.0.1'].map((address) => [address, publicAddress(address)]))));
