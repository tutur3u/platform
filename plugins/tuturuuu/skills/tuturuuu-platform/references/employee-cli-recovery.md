# CLI employee recovery authorization

Keep CLI employee admission confined to the operation-scoped `cli-recovery`
route. Verify the unchanged platform CLI access token and CLI origin, freshly
check required MFA, and reuse current employee administrator checks with actor
bound only to verified subject. Require the canonical valid signed email to match
the fresh confirmed Auth email for CLI recovery reads and writes, even across
internal address changes. Preserve ordinary Infra authorization behavior.
Inspect the owned existing operation before any claim; resume requires an exact
fresh `retry_ready` version-3 tuple, path/key binding and retained audit identity.
Reuse explicit adjudication/readback and journal phase authorization through DI;
never substitute an authorized literal or actor from payload. Clients must make
one explicit dispatch without automatic 401 refresh/replay. Reauthorize after all
awaited resume work before disclosure; denial can follow a committed mutation,
so withhold the result, retain original evidence and guide inspection without
replay. Typed clients accept only 200 adjudication readback, 201 created, 202
pending and 409 conflict with matching payloads. See the
[CLI recovery runbook](https://github.com/tutur3u/internal-docs/blob/main/apps/docs/build/development-tools/employee-cli-recovery.mdx)
and the focused CLI recovery authorization/boundary/client tests. Independent
review and exact Web build CI precede release-owner runtime acceptance.


For later original-operation outcome readback with the same CLI credential, use
`GET .../cli-recovery?view=outcome` through `observeEmployeeCliRecoveryOutcome`.
Reuse the existing observation factory with the CLI authorizer and an inspect /
provider-get-only connection. Keep original actor/operation binding, independent
provider read then fresh SQL proof, and final CLI authorization. Preserve default
rejection GET and strict POST resume. The outcome client uses the observation
schema and original target/email/creation-name binding, accepting only 200 created
or stopped and 202 pending, with no automatic refresh or replay. Terminal active
rename provenance may expose current displayName plus immutable creationDisplayName;
never widen the mutation schema. Regressions live in the CLI outcome route/client
tests, including one-dispatch HTTP matrix and no mutation calls.
