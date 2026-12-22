# Lumen

Notes, tasks and research data that stay on your own computer, with a graph of
how they connect. A research project by Tuturuuu. No account is needed.

[Download Lumen](https://tuturuuu.com/download#lumen) or read [how it works](app/README.md).

The source is in `app/`. It is built with its own locked dependencies and is not
part of this repository's Bun workspace, so run its commands from that folder:

```sh
cd apps/lumen/app
bun install --frozen-lockfile --ignore-scripts
bun run test
```

[Release a version](app/release/README.md) with the **Release Lumen** workflow.
