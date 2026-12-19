# Wave 4 gateway rollback

At each publish, record the prior 100%-serving gateway deployment and version
IDs and the new version ID. Capture `GATEWAY_MOUNTED_PATHS` and the service
binding from the serving version. For a signed-in app, keep its Web record
pending until the gateway and satellite each serve the accepted version at
100%. Check the signed-in callback at the mounted path and issue the signed
acceptance receipt. Then land the app's separate Web activation commit.
The hosted Web publisher checks current serving IDs, the exact mount pair
and binding, and the receipt before upload, staging and traffic promotion.
Forms and Git switch SEO and the legacy 301 through the app Worker alone.

For a selective rollback, first restore the selected app's legacy passthrough
and verify it serves. For Forms and Git, publish the app in shadow mode
before removing the gateway mount. Return the app's Web record to `pending`.
Publish every serving Web artifact that can advertise the mount. Check the
launcher, mounted sign-in return, and the fallback family. Verify the
selected app's return to its subdomain and the other apps' continued use of
their apex mounts.

Capture the latest 100%-serving gateway with
`node scripts/ci/gateway-deploy-config.mjs capture "$serving"`. After the
rollback decision lands, prepare the source and exact serving-config delta.

```sh
node scripts/ci/wrangler-usage.js prepare-mount-rollback "$serving" "$app" "$decision_url" "$new_dir"
node scripts/ci/gateway-web-removal.mjs "$app" "$new_dir/receipt.json"
node scripts/ci/gateway-cf-publication.mjs stage-mount-rollback "$new_dir" "$upload_dir"
```

The Web check reads the captured gateway's active family bindings and each
routed Vinext Worker's current 100%-serving version, including web-rest. It
requires every version to carry the same new active list, and it refuses a
missing list or a version that still advertises the removed app. Set
`VINEXT_MOUNT_READ_TOKEN` to the protected read credential. Capture the check
as evidence and rerun it immediately before upload and again before switching
traffic.

The rollback plan emits the app-only source delta, its guard-normalized
digest, qualified allowlist and a private upload config. Publish through the
gateway or Security Desk path, with a source commit removing the same app.
The ordinary publisher merges serving mounts back in. A `cf-prebuilt` plan
has a disposable Build Output with the exact bindings. A `version-config`
plan includes `version-upload.json` for the pinned Wrangler version-only
upload, which preserves non-default service environments. The approved
gateway operator uses this command with that plan.

```sh
bunx wrangler versions upload --config "$upload_dir/version-upload.json" --keep-vars
```

Read back the version-only upload and compare all retained variables, service
targets, environments, entrypoints and secret names. Confirm the selected
app's path pair and service are absent. Recheck the Web list and assert the
captured gateway is still serving before upload and activation with
`node scripts/ci/gateway-deploy-config.mjs assert-current "$serving"`.
If the gateway advanced, recapture and requalify.

When the prior version contains the desired full gateway state, restore it
with the pinned command from the repository root.

```sh
bunx wrangler versions deploy "$prior_gateway_version@100%" --config apps/gateway/wrangler.jsonc --yes
```

Use either operation through the authorized publish path. Confirm the
serving version and routes after the rollback.

## Drive

Capture the prior version at the Drive publish. Set `app=drive` for the
selective rollback. Remove `/drive` and `/drive/*` with `MOUNT_DRIVE`.

## Chat

Capture the prior version at the Chat publish. Set `app=chat` for the
selective rollback. Remove `/chat` and `/chat/*` with `MOUNT_CHAT`.

## CMS

Capture the prior version at the CMS publish. Set `app=cms` for the
selective rollback. Remove `/cms` and `/cms/*` with `MOUNT_CMS`.

## Forms

Capture the prior version at the Forms publish. Set `app=forms` for the
selective rollback. Remove `/forms` and `/forms/*` with `MOUNT_FORMS`.

## Git

Capture the prior version at the Git publish. Set `app=git` for the
selective rollback. Remove `/git` and `/git/*` with `MOUNT_GIT`.

## AI

Capture the prior version at the AI publish. Set `app=ai` for the
selective rollback. Remove `/ai` and `/ai/*` with `MOUNT_AI`.

## Docs

Capture the prior version at the Docs publish. Set `app=docs` for the
selective rollback. Remove `/docs` and `/docs/*` with `MOUNT_DOCS`.

## Sheets

Capture the prior version at the Sheets publish. Set `app=sheets` for the
selective rollback. Remove `/sheets` and `/sheets/*` with `MOUNT_SHEETS`.

## Slides

Capture the prior version at the Slides publish. Set `app=slides` for the
selective rollback. Remove `/slides` and `/slides/*` with `MOUNT_SLIDES`.

## Wiki

Capture the prior version at the Wiki publish. Set `app=wiki` for the
selective rollback. Remove `/wiki` and `/wiki/*` with `MOUNT_WIKI`. The
Web carve-outs `/wiki/p`, `/wiki/s`, `/wiki/lumen` and `/wiki/tuturuuu` stay
on Web either way. Remove the mount before any `tuturuuu-wiki` Worker rollback.

## Worlds build-info route

Only GET and HEAD of `tuturuuu.com/worlds/api/build-info` reach
`tuturuuu-worlds` through `BUILD_INFO_WORLDS`; it is no mount, and every other
`/worlds` path stays on Web. Capture the prior version at the publish. The
instant rollback is that prior gateway version at 100%. To remove the route
forward, delete its entry in `apps/gateway/src/build-info-routes.json` and
the `BUILD_INFO_WORLDS` binding in `wrangler.jsonc` (the binding guard pairs
them), then publish the gateway: deploys keep live service bindings, so the unused
binding stays until a reviewed removal, and removing the live binding itself
takes a version-only upload of a config without it. A full `/worlds` mount
serves its own build-info and needs no route.

## External

Capture the prior version at the External publish. Set `app=external` for the
selective rollback. Remove `/external` and `/external/*` with `MOUNT_EXTERNAL`.
Remove the mount before any `tuturuuu-external` Worker rollback. External is
sessionless: it has no Web activation record and no legacy-host redirect, so
skip the passthrough and `pending` steps above; `gateway-web-removal.mjs`
accepts it through `SESSIONLESS_MOUNTS`.

## Track

Capture the prior version at the Track publish. Set `app=track` for the
selective rollback. Remove `/track` and `/track/*` with `MOUNT_TRACK`, and keep
`scripts/web-mount-activations/track.txt` at `pending` so Web never links to
the removed mount. Remove the mount before any `tuturuuu-track` Worker
rollback. `track.tuturuuu.com` keeps serving the Worker in root mode either
way.

## Inventory

The committed gateway config leaves `/inventory` unmounted until the mounted
Square connection serves its `/inventory` base. Mounting it again adds the
path pair, `MOUNT_INVENTORY` and a fresh admission in one commit.

Capture the prior version at the Inventory publish. Set `app=inventory` for
the selective rollback. Remove `/inventory` and `/inventory/*` with
`MOUNT_INVENTORY`, and keep `scripts/web-mount-activations/inventory.txt` at
`pending` so Web never links to the removed mount. Remove the mount before any
`tuturuuu-inventory` Worker rollback. `inventory.tuturuuu.com` keeps serving
the Worker in root mode either way.

## Whiteboards

Capture the prior version at the Whiteboards publish. Set `app=whiteboards` for
the selective rollback. Remove `/whiteboards` and `/whiteboards/*` with
`MOUNT_WHITEBOARDS`, and keep `scripts/web-mount-activations/whiteboards.txt` at
`pending` so Web never links to the removed mount. `/whiteboards` then goes back
to Web. Remove the mount before any `tuturuuu-whiteboards` Worker rollback.
While `whiteboards.tuturuuu.com` has no route, the mount is the Worker's only
public entry.

## Storefront

Capture the prior version at the Storefront publish. Set `app=storefront` for
the selective rollback. Remove `/storefront` and `/storefront/*` with
`MOUNT_STOREFRONT`, and keep `scripts/web-mount-activations/storefront.txt` at
`pending` so Web never links to the removed mount. `/storefront` then goes back
to Web. Remove the mount before any `tuturuuu-storefront` Worker rollback.
`store.tuturuuu.com` and its alias hosts keep serving the Worker in root mode
either way.
