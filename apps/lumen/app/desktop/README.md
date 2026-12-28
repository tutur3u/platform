# Lumen for macOS

An Electron window around the standalone Lumen executable. The window loads only
Lumen's own service on `127.0.0.1`. Everything else is blocked, except `https`
links, which open in your browser, and files that Lumen exports.

| File | Purpose |
| --- | --- |
| `main.cjs` | window, network policy and shutdown |
| `window.cjs` | the size, place and form of the window, kept in `window.json` |
| `service.cjs` | starts Lumen, stops it with the window, keeps one address. The Lumen executable has a command of its own for that, `desktop-guardian` |
| `downloads.cjs` | asks where an exported file goes, and puts it there once it is whole |
| `release.cjs` | menus and signed updates in the installed app |
| `needs.cjs` | keeps back an update that needs a newer macOS than this Mac has |
| `offer.cjs`, `upgrade.cjs` | the one-click upgrade to Tuturuuu: the signed offer that switches it on, the download, its checks and the handover. `upgrade-to.json` holds the fixed facts about Tuturuuu; while one is empty there is no upgrade. The address is empty now, so this version never offers it |
| `native.cjs`, `updates.cjs` | menus and local build reports in a development copy |
| `workshop.cjs` | the sample graph in a development copy |

The installed app keeps its data in `~/Library/Application Support/Lumen`. A
development copy keeps it in `profile/`, starts with a synthetic sample and never
opens your keychain.

## Develop

Build the executable with `bun release/build.ts --compile-only`, copy
`dist/preview/lumen-darwin-arm64` here, then run:

```sh
npm ci
node --test *.test.cjs test.cjs
npm start
```

`upgrade-way.test.cjs` runs the whole upgrade with the real programs of macOS and a stand-in for Tuturuuu
(`test/upgrade/stand-in.ts`). `test/upgrade/offer.mjs` makes and signs an offer with a test key. Neither is packed.

`node release/package-mac.mjs ELECTRON_APP LUMEN_BINARY OUTPUT_APP` assembles an
unsigned `Lumen.app` from a verified Electron runtime. Leave `LICENSE` and
`LICENSES.chromium.html` from the Electron download beside `ELECTRON_APP`: both go
into the app. It turns off three Electron switches (`release/fuses.mjs`), and the
installed app closes at once when it is started with a command line switch.

## Icon

`Lumen.icon` is the source; open it in Icon Composer. After a change, compile it again into `Assets.car`:

```sh
xcrun actool Lumen.icon --compile OUT --app-icon Lumen --output-partial-info-plist OUT/icon.plist \
  --platform macosx --minimum-deployment-target 12.0 --include-all-app-icons
```

`Lumen.icns` is what macOS versions without layered icons show.
