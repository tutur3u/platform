# A release that is built on Linux

The **Release Lumen from Linux** workflow builds and tests a version on Linux and needs
a Mac only to put the app together, sign it and notarize it. `lumen-release.yaml`
builds on a Mac, needs no receipt and stays usable, and so does the way in `OWN-MAC.md`.
Start only one of them for a version.

1. **Build and test the commit on our own Mac.** Use a fresh checkout of the head of
   `main`, on a Mac with Apple silicon, Node 24 and Google Chrome.

   ```sh
   node scripts/lumen-release/linux-release.mjs receipt ../receipt.json
   ```

   This checks the types, runs all tests, also those that need a Mac, builds every
   program and tries the Mac one. When all of it has passed, it writes the receipt: the
   commit, the version, the SHA-256 of `SHA256SUMS`, and how many tests ran. If anything
   fails, there is no receipt. Correct the cause and begin again.

2. **Start the release with that receipt.** It is refused once `main` has moved on.

   ```sh
   node scripts/lumen-release/linux-release.mjs release ../receipt.json
   ```

   Use only the file that step 1 wrote. Never put a receipt together by hand, and never
   take a SHA-256 for it from the log of a workflow.

3. **When the run is done**, download and open its sealed files as
   `apps/lumen/app/release/README.md` says. Continue as with every release: the signed
   update test, the check on a clean Mac, then `publish.mjs`.

If the job that signs gets no Mac, start only that job again. It can use the programs of
the run for three days, also after `main` has moved on.

A test that Linux or our own Mac leaves out has to be in `skipped-tests.json`. For a new
test that needs a Mac, add its name under `linux` and its file to `mac-tests.json`. The run
says in its summary which tests were left out.

The tests in `apps/lumen/app/desktop` are found by their names. One that starts the Mac
program, or packs an app with `ditto` and does not skip itself, also has to be under
`desktop` in `mac-tests.json`, because Linux cannot run it.
A test that is skipped there, or a file without tests, stops the release.
