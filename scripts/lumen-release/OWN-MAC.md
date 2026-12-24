# A release that is signed on our own Mac

The **Build Lumen unsigned** workflow builds and tests a version at GitHub, on Linux only
and without credentials. Our own Mac signs the app and has Apple check it. No job waits
for a Mac at GitHub. `lumen-release.yaml` and `lumen-linux-release.yaml` stay usable. Use
only one of the three for a version.

1. **Run the tests that need a Mac**, in a fresh checkout of the head of `main`, on a Mac
   with Apple silicon, Node 24, Bun 1.4.4 and Google Chrome. The workflow has no Mac, so nothing else
   runs them. Go on only when they are green, and keep the log, the commit it belongs to
   and the checksum of the tested program with the release.

   ```sh
   cd apps/lumen/app
   bun install --frozen-lockfile --ignore-scripts
   bun release/build.ts --compile-only
   cp dist/preview/lumen-darwin-arm64 desktop/
   python3 -I release/smoke.py desktop/lumen-darwin-arm64 "$(node -p "require('./package.json').version")"
   node ../../../scripts/lumen-release/linux-release.mjs desktop
   node ../../../scripts/lumen-release/linux-release.mjs mac
   shasum -a 256 desktop/lumen-darwin-arm64
   ```

2. **Start the workflow** for that same commit, before `main` moves on.

   ```sh
   gh workflow run lumen-unsigned-build.yaml --ref main -f expected_sha=COMMIT
   ```

   Two machines build the app and the programs. The tests run beside them, and one job
   waits for the checks of the commit on `main`. When all are green, the last job compares
   both builds file by file. Only if they are equal, GitHub signs a statement about the app
   that names the commit and this workflow, and then the run stores `PROGRAMS.sha256`.

3. **Fetch both builds of the run.**

   ```sh
   for part in macos-build-1 macos-build-2 standalone-build-1; do
     gh run download RUN --name lumen-unsigned-$part --dir path/to/$part
   done
   shasum -a 256 path/to/standalone-build-1/lumen-darwin-arm64
   ```

   This checksum has to be the one from step 1, because the tests count only for the
   program that is signed. If it is another one, stop here.

4. **Sign on our own Mac.** An account that does nothing else holds the key there. It takes
   only an app that GitHub's statement covers, for this workflow as it was reviewed, and
   writes every signature into a list that no other account can change. After a change to
   `lumen-unsigned-build.yaml` it signs nothing until the new text has been reviewed for it.

5. **Put the release together** from the signed files and the programs of the same run.

   ```sh
   node scripts/lumen-release/linux-release.mjs collect path/to/signed \
     path/to/standalone-build-1 path/to/lumen-release
   ```

6. **Continue as with every release:** the signed update test, the check on a clean Mac,
   then `publish.mjs` with the number of the run, on the Mac that signed. It refuses
   programs that the run did not make, and Mac files that the list does not name for this
   commit and version.
