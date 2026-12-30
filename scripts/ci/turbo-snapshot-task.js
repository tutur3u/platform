// Entry point for jobs that run Turbo tasks from a full checkout. Only these can
// compute strict digests, so jobs that sign or move results never load them.
const { main } = require('./turbo-snapshot');
const { strictDigests, currentToolchain } = require('./turbo-snapshot-strict');

main(() => strictDigests({ toolchain: currentToolchain() }).digests);
