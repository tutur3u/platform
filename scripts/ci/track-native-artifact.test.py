"""Source-only regressions for the track artifact wrapper."""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/ci/track-native-artifact.py"
SHA = "d" * 40
CONTRACT = r"""
import importlib.util
import json
from pathlib import Path
spec = importlib.util.spec_from_file_location("track_artifact", Path(r"%s"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
loaded = module.load()
print(json.dumps({
    "name": loaded.IDENTITY["name"],
    "workers_dev": loaded.IDENTITY["workers_dev"],
    "preview_urls": loaded.IDENTITY.get("preview_urls"),
    "routes": "routes" in loaded.IDENTITY,
    "vars": loaded.IDENTITY["vars"],
    "noindex": loaded.IDENTITY["vars"]["TUTURUUU_NOINDEX"],
    "defaults": loaded.NORMALIZED_DEFAULTS,
    "receipt": loaded.RECEIPT,
    "public": list(loaded.PUBLIC_FILES),
}))
""" % SCRIPT


def contract(profile=None, extra_env=None):
    env = os.environ.copy()
    env.pop("VITE_TRACK_NATIVE_PROFILE", None)
    env.pop("TRACK_SOURCE_SHA", None)
    env.pop("APPS_SOURCE_SHA", None)
    env.pop("TUTURUUU_NOINDEX", None)
    if profile is not None:
        env["VITE_TRACK_NATIVE_PROFILE"] = profile
    if extra_env:
        env.update(extra_env)
    return subprocess.run(
        [sys.executable, "-c", CONTRACT],
        cwd=ROOT,
        env=env,
        check=False,
        capture_output=True,
        text=True,
    )


class TrackArtifactTest(unittest.TestCase):
    def test_staging_identity_is_route_free_and_noindex(self):
        completed = contract()
        self.assertEqual(completed.returncode, 0, completed.stderr)
        payload = json.loads(completed.stdout)
        self.assertEqual(payload["name"], "tuturuuu-track-vite-staging")
        self.assertIs(payload["workers_dev"], False)
        self.assertIs(payload["preview_urls"], False)
        self.assertIs(payload["routes"], False)
        self.assertEqual(payload["noindex"], "1")
        self.assertEqual(payload["receipt"], "track-native-artifact.json")

    def test_production_identity_is_route_free(self):
        completed = contract("production")
        self.assertEqual(completed.returncode, 0, completed.stderr)
        payload = json.loads(completed.stdout)
        self.assertEqual(payload["name"], "tuturuuu-track")
        self.assertIs(payload["workers_dev"], False)
        self.assertIs(payload["preview_urls"], False)
        self.assertIs(payload["routes"], False)
        self.assertEqual(payload["noindex"], "0")
        self.assertEqual(
            payload["vars"],
            {
                "TUTURUUU_NOINDEX": "0",
                "NODE_ENV": "production",
                "TUTURUUU_REQUIRE_SECRETS": "1",
                "NEXT_PUBLIC_APP_URL": "https://track.tuturuuu.com",
                "NEXT_PUBLIC_WEB_APP_URL": "https://tuturuuu.com",
            },
        )
        self.assertEqual(payload["defaults"]["topLevelName"], "tuturuuu-track")

    def test_production_refuses_noindex_env(self):
        completed = contract("production", {"TUTURUUU_NOINDEX": "1"})
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("TUTURUUU_NOINDEX=1", completed.stderr)

    def test_unknown_profile_is_refused(self):
        completed = contract("prod")
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("Unknown track native profile", completed.stderr)

    def test_source_sha_channel_rejects_generic_fallback(self):
        env = os.environ.copy()
        env["APPS_SOURCE_SHA"] = SHA
        env.pop("TRACK_SOURCE_SHA", None)
        env["VITE_TRACK_NATIVE_PROFILE"] = "production"
        completed = subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                "seal",
                "/nonexistent",
                "--receipt",
                "/tmp/unused.json",
            ],
            cwd=ROOT,
            env=env,
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(completed.returncode, 0)


if __name__ == "__main__":
    unittest.main()
