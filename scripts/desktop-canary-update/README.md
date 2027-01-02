# Update test: signed Canary, older build to newer build

Hosted Mac only, started by hand from protected main
(`.github/workflows/desktop-canary-update-use.yaml`). Two jobs:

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

A stop writes `FAIL APP` or `NOT TESTED TEST`, the step and the word.

Not shown: the update on a person's Mac, Canary's own updater, a real AI answer.
The network is on, so an app that replaced itself would be found by its code hash.
