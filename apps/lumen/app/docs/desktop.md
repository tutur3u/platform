# Open Lumen from your desktop

Search for **Lumen** and open it. If the local server has stopped, Lumen starts
it in the background. If it is running, Lumen opens the existing session in
your default browser. Closing the tab leaves the server running.

| Platform | Where to look |
| --- | --- |
| macOS | Spotlight, Raycast or Finder → Home → Applications → Lumen.app |
| Windows | Start → Lumen |
| Linux | Applications → Office → Lumen, or search for Lumen |

If a tab loses its connection, choose **Relaunch Lumen** and allow the browser
to open Lumen. If the browser shows another app, cancel and use the app menu.
Any website can ask your browser to open `lumen://open`. This can start Lumen
or bring an existing session to the front. The launcher ignores supplied
arguments and opens only its own local session. Allow requests from pages you trust.

Keep the clone and Bun installed. The launcher remembers their absolute paths,
the data folder, the chosen port (default 4747) and whether the keychain is off.

## Set up or repair after an upgrade

If your launcher is missing after an upgrade, choose **Set up launcher** or
**Repair launcher** in the one-time notice. You can dismiss it and use
**Settings → Updates → Desktop launcher** later. This works even if automatic
update checks are off. Upgrading alone never installs a launcher.

- **Set up launcher** adds Lumen to your app menu for the current user.
- **Repair launcher** restores missing files or updates a verified shortcut
  to use this copy of Lumen, Bun, the configured port and keychain setting.
  All projects use the same root data folder. Changing projects does not
  change where the shortcut starts.
- **Set up links** retries link registration when the system has no handler.
  If links need approval, open Lumen from the app menu. Choose Lumen for
  the `lumen` protocol in your system’s default apps
  if available. Allow the browser to open Lumen when prompted. If another app
  already handles these links, Lumen leaves that choice in place.
- If the setup record or app differs, check the existing app and the
  `desktop-<platform>.json` record in your Lumen data folder. Keep any
  custom files. Move a conflicting shortcut aside only after verifying its
  owner. Choose **Check again** to refresh the status.
- If setup fails, check write access to the application and data folders.
  Try again from a local desktop session. A failed repair can leave a
  `.lumen-backup-*` folder beside the original if another file took its
  place. Inspect both copies before moving anything.

## Install

The standard installer creates the launcher for the current user. Run
`./install.sh` on macOS or Linux, or `.\install.ps1` on Windows with Bun 1.3
or newer. On Windows you can also choose **Run with PowerShell** in Explorer
if your system policy allows scripts. Use a private, local Windows profile
folder for your data so files inherit the right access permissions.

| Setting | macOS and Linux | Windows |
| --- | --- | --- |
| Install without starting | `--no-start` | `-NoStart` |
| Skip desktop integration | `--no-desktop` | `-NoDesktop` |
| Choose a port | `--port 4800` | `-Port 4800` |
| Start without opening a browser | `--no-open` | `-NoOpen` |

The installer skips desktop integration in CI, over SSH, on Linux without a
graphical session, or when `LUMEN_NO_DESKTOP=1`. Skipping it leaves any
existing launcher in place. The installer’s **Skip desktop integration**
option also suppresses the upgrade notice on a new installation. The Settings
action remains available in a local graphical session. With
`LUMEN_NO_DESKTOP=1`, in CI, over SSH or on headless Linux, the in-app
action is disabled. To install explicitly from a terminal, run
`bun run lumen desktop install` once from the clone in a desktop session.
Add `--port 4800` if needed. Use the same `LUMEN_HOME` as at setup.

## How relaunch works

The browser asks the system to open exactly `lumen://open`. The launcher ignores
the incoming location and its parameters. It accepts no credentials, destination
URL, command or file from a link. Lumen checks the running process and opens
the loopback session using a private local file. Anyone who can read the session
file can use the session, so keep the data directory private.

The installer leaves an existing application or protocol association alone.
On Linux it advertises the scheme through the desktop MIME cache without
editing your default-app preferences. For link support, install the desktop's
`xdg-utils` and `desktop-file-utils` packages before setup. If link handling
is unavailable, use the app menu. On macOS check that Raycast includes
`~/Applications` if the app appears in Finder but is missing in search.

## Remove or relocate

Run `bun run lumen desktop remove` in the original clone before moving it
or removing Bun. To reinstall, run the installer again in the new location.
Removal preserves your data and leaves running
servers alone. It checks the launcher against the installation record in the
data folder. If the launcher has been edited or replaced, inspect it manually
before removing anything.

If the launcher cannot start Lumen, check that the clone still exists, Bun is
available and the port is free. Run `bun run lumen start` from the clone for
diagnostics. Keep the session link printed in the terminal private.
