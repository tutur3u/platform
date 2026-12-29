# Signed app in use

These scripts install the signed app, use it, turn the network off and delete
its data afterwards. `mac.mjs` has all commands that change a Mac. It refuses to
load unless GitHub hosts the Mac.

## Where the tests run

A test may run only on a Mac that GitHub hosts if what it starts can do one of
these:

- end programs
- change the network
- touch `/Applications`

This also holds when made-up programs stand in for the real ones. A failure or a
clean-up can remove a stand-in while something still uses it. `hostedOnly` in
`signed-use.test.mjs` skips such a test everywhere else and says so.

Name a stand-in by its whole path, never through the search path. End what a
test has started before its files are removed.

The checks of a pull request run this folder on Linux, and
`bun run test:scripts` runs it on any computer. Both skip the tests for hosted
Macs, so a green check says nothing about them. Run the folder on a hosted Mac
before a change here is merged, and read that nothing was skipped.
