# Vendored libpg_query (WebAssembly)

`scripts/ci/pg-parser.mjs` loads these files so the production migration guard
can parse SQL with PostgreSQL 17's own grammar in a plain `node` step, with no
install or network access.

| File               | Source in `@libpg-query/parser@17.8.0` | SHA-256                                                            |
| ------------------ | -------------------------------------- | ------------------------------------------------------------------ |
| `libpg-query.cjs`  | `wasm/libpg-query.js`                  | `dc04bcba7e4a3c8eb53de5be2714fe536fd1359a54561f768d5d83c309f78751` |
| `libpg-query.wasm` | `wasm/libpg-query.wasm`                | `11aec8e1a6c21267c163580342ef27d4a20915f6eca38f1b14d79ecd02685d3f` |

- Package: <https://www.npmjs.com/package/@libpg-query/parser>, built from
  <https://github.com/constructive-io/libpg-query-node> on
  <https://github.com/pganalyze/libpg_query> (`17-latest`).
- Tarball integrity:
  `sha512-et34pvQ2SPX6uD5JmbBh/gZjIVr0bTt582odIaWJAUZM2UM8p2CZtdvWL6glkCs5D7Dg5h/4pfQo7eHuo5mWcQ==`
  (shasum `0a88594e0d322d76ad39bdc7665dcb15fcc964e3`).
- The loader refuses either file unless its digest matches `PINNED_SHA256`,
  and refuses a parser whose reported server version differs from
  `PARSER_SERVER_VERSION` (`170007`).

## Licenses

- `LICENSE`: MIT, the Node wrapper and Emscripten glue.
- `LICENSE.libpg_query`: BSD 3-Clause, libpg_query compiled into the module.
- `COPYRIGHT.postgresql`: PostgreSQL License, the PostgreSQL parser sources
  compiled into the module.

## Updating

1. `npm pack @libpg-query/parser@<version>` in a scratch directory and compare
   the tarball's `sha512` with `npm view @libpg-query/parser@<version> dist.integrity`.
2. Copy `wasm/libpg-query.js` to `libpg-query.cjs` and `wasm/libpg-query.wasm`
   here, refresh the license files, and update the table above.
3. Update `PINNED_SHA256` and, for a new PostgreSQL major or minor,
   `PARSER_SERVER_VERSION` in `scripts/ci/pg-parser.mjs`.
4. Run `node --test scripts/ci/production-migration-sql-*.test.mjs` and rescan
   `apps/database/supabase/migrations`. Explain every changed verdict in the
   pull request.
