# Signing Tuturuuu (Dev)

`.github/workflows/desktop-dev-sign.yaml` builds one reviewed commit and signs
the app with our Developer ID, so that macOS knows each later build as the same
app. It publishes nothing. The signed app leaves the run only encrypted and is
deleted after a day.

1. Push the reviewed commit as the tip of a branch in this repository, after a
   secret scan of every commit on it. The branch is public.
2. Add `approvals/BUILD.json` to main through its own reviewed pull request:

   ```json
   {
     "schema": 1,
     "kind": "dev-sign",
     "app": "com.tuturuuu.desktop.dev",
     "architecture": "arm64",
     "source_sha": "all 40 characters",
     "source_tree": "all 40 characters",
     "build": "1010",
     "sign": true,
     "publish": false,
     "reviews": [
       { "reviewer": "who", "source_sha": "the same", "result": "yes" }
     ],
     "valid_from": "2026-12-30T04:00:00Z",
     "until": "2026-12-30T10:00:00Z"
   }
   ```

   It holds for 24 hours at most.
3. Start the workflow on main with the commit and the build number. A build
   number works once, also after a failure. The next try takes the next number.
4. Once the build is installed, add its entry of "What's new" to main as
   `history/BUILD/build.json`, or the next one tells the same changes again.

The build job runs the code of the commit and has no credentials. The signing
job runs scripts from main only. It never installs from the commit or starts the
app, and it refuses any other app ID, name, link, engine or update address.
The workflow does not run the tests of the app: the approval stands for them.
