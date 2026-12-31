# Signing Tuturuuu (Nightly)

`.github/workflows/desktop-preview-release.yaml` builds one approved commit of
main for Apple silicon, signs and notarizes it, and reads the result back on
another Mac. It publishes nothing. An app leaves a Mac only encrypted, and
GitHub deletes it after a day.

It refuses every run until `policy.json` holds both engine checksums and
`enabled` is `true`, and every signing job on main holds the shared lock below.

## One build

1. Pick a commit on main, at most 7 days old, that already has this workflow
   unchanged. Secret scan, Type Check, Oxc and the unit tests must be green on
   exactly that commit.
2. Add `approvals/BUILD.json` to main through its own reviewed pull request.
   `BUILD` is YYMMDDNN and higher than every build that was ever started here:

   ```json
   {
     "schema": 1,
     "kind": "nightly-sign",
     "app": "com.tuturuuu.desktop.nightly",
     "architecture": "arm64",
     "source_sha": "all 40 characters",
     "source_tree": "all 40 characters",
     "build": "27010701",
     "sign": true,
     "publish": false,
     "news": {
       "version": "1.1.0",
       "at": "2027-01-07T01:00:00Z",
       "number": 27010701,
       "changes": [
         {
           "id": "search",
           "about": "tuturuuu",
           "kind": "better",
           "text": {
             "en": "Search finds more files.",
             "vi": "Tìm kiếm được nhiều tệp hơn."
           }
         }
       ]
     },
     "reviews": [
       { "reviewer": "who", "source_sha": "the same", "result": "yes" }
     ],
     "valid_from": "2027-01-07T01:00:00Z",
     "until": "2027-01-08T01:00:00Z"
   }
   ```

   The version is the one of the commit. Each line of "What's new" needs new
   words in both languages. A line that an earlier build had stops the run.

3. Start the workflow on main with the commit and the build number. A number
   works once, also after a failure. The next try takes the next number.
4. After a green run, add its `news` to main as `history/BUILD.json`. The next
   build stops without it.

## The lock

Every job with the Developer ID certificate runs in the concurrency group
`desktop-developer-id` with `queue: max`: one signs, up to 100 wait, and none is
thrown away. GitHub lets them in by the time each began to wait, and does not
promise that order.

An approval can end while its job waits. So the signing job reads everything
again when it starts, before the certificate, and after Apple's answer.

A new workflow with the certificate has to be added to `signers` in
`approval.mjs` and to `SIGNERS` in `scripts/desktop-dev/approval.mjs`. The tests
of both compare the list with the workflows.

## What runs where

The build job runs code of the commit and has no credentials and no shared cache;
`build.sh` calls the app's own build directly for that reason. The signing and
the reading job run scripts of main only and never start the app.
