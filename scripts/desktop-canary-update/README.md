# Update test: signed Canary, older build to newer build

Hosted Mac only, started by hand from protected main
(`.github/workflows/desktop-canary-update-use.yaml`). Three jobs:

- `update`: install the older app, write a task, a note (a page in Docs; this Mac
  has no Notes app without an account) and a form, replace the app by two
  renames, read all entries, write one more, then put the older app back. There
  everything from before the update has to show; whether the entry of the newer
  app is `still there` or `lost` is only logged. A made-up AI key that the older
  app saved has to be found by the newer one, and one that the newer app saved,
  after a new start. Then both are removed in the app's own way and have to stay
  gone after one more start: `../desktop-nightly/key-check.mjs`.
- `control`: the same update with the data folder moved away. It has to be
  noticed.
- `exchange`: the exchange program as it is on main exchanges the two
  (`exchange.mjs`), against a feed on that Mac alone with keys of that one run
  (`feed.mjs`). `quits.mjs` stands in for the app that stages the newer one and
  quits. The trial start and the way back at a start are the ones inside the
  signed apps. The older app stays when the offer is withdrawn or the newer one
  was changed, and comes back by itself when the newer one ends at once. When the
  program is killed at three moments, the older one opens again. When somebody
  opens the app meanwhile, one of the two opens. Last, the newer one is put in
  place. All entries are read after each.

A stop writes `FAIL APP` or `NOT TESTED TEST`, the step and the word.

Not shown: the update on a person's Mac, how Canary loads and opens an update with
the Keychain, what the running app checks before it quits for an update and how it
quits, whether the exchange program inside the older app is the one on main, a real
AI answer.
The network is on, so an app that replaced itself would be found by its code hash.
