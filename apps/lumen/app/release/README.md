# Releases

The **Release Lumen** workflow in this repository builds a version from `main`.
It compiles the executables and the Mac app without credentials. A second job
signs the Mac app, sends it to Apple for notarization and verifies the result.
Files are published in
[tutur3u/lumen-releases](https://github.com/tutur3u/lumen-releases/releases).

| File | For |
| --- | --- |
| `Lumen-macos-arm64.dmg` | first installation on a Mac |
| `Lumen-macos-arm64.zip`, `releases.json` | updates of the installed Mac app |
| `lumen-darwin-arm64`, `lumen-linux-*`, `lumen-windows-x64.exe` | standalone executables |
| `install.sh`, `install.ps1` | standalone installers |
| `VERSION`, `SHA256SUMS` | version and checksums |

To release, raise `version` in `package.json` and add it to the changelog view.
Published versions are never replaced. Fix a problem in a new version.

To build locally with Bun 1.4.4:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run typecheck
bun run test
bun run build:release
```
