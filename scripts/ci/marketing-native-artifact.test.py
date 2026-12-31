"""Source-only regressions for the marketing artifact wrapper."""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/ci/marketing-native-artifact.py"
SHA = "d" * 40
PUBLIC_VALUES = {
    "NEXT_PUBLIC_SUPABASE_URL": "https://project.supabase.invalid",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY": "sb_publishable_example",
}
CONTRACT = r"""
import importlib.util
import json
from pathlib import Path
spec = importlib.util.spec_from_file_location("marketing_artifact", Path(r"%s"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
loaded = module.load()
print(json.dumps({
    "name": loaded.IDENTITY["name"],
    "workers_dev": loaded.IDENTITY["workers_dev"],
    "preview_urls": loaded.IDENTITY.get("preview_urls"),
    "routes": "routes" in loaded.IDENTITY,
    "vars": loaded.IDENTITY["vars"],
    "defaults": loaded.NORMALIZED_DEFAULTS,
    "receipt": loaded.RECEIPT,
    "public": list(loaded.PUBLIC_FILES),
}))
""" % SCRIPT


def contract(profile=None, extra_env=None):
    env = os.environ.copy()
    env.pop("VITE_MARKETING_NATIVE_PROFILE", None)
    env.pop("MARKETING_SOURCE_SHA", None)
    env.pop("APPS_SOURCE_SHA", None)
    env.pop("TUTURUUU_NOINDEX", None)
    for name in PUBLIC_VALUES:
        env.pop(name, None)
    if profile is not None:
        env["VITE_MARKETING_NATIVE_PROFILE"] = profile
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


class MarketingArtifactTest(unittest.TestCase):
    def test_staging_identity_is_noindex(self):
        completed = contract()
        self.assertEqual(completed.returncode, 0, completed.stderr)
        payload = json.loads(completed.stdout)
        self.assertEqual(payload["name"], "tuturuuu-marketing-vite-staging")
        self.assertIs(payload["workers_dev"], True)
        self.assertIsNone(payload["preview_urls"])
        self.assertIs(payload["routes"], False)
        self.assertEqual(payload["vars"], {"TUTURUUU_NOINDEX": "1"})
        self.assertEqual(payload["receipt"], "marketing-native-artifact.json")

    def test_production_identity_is_route_free_and_indexable(self):
        completed = contract("production", PUBLIC_VALUES)
        self.assertEqual(completed.returncode, 0, completed.stderr)
        payload = json.loads(completed.stdout)
        self.assertEqual(payload["name"], "tuturuuu-marketing")
        self.assertIs(payload["workers_dev"], False)
        self.assertIs(payload["preview_urls"], False)
        self.assertIs(payload["routes"], False)
        self.assertEqual(payload["vars"], {"TUTURUUU_NOINDEX": "0", **PUBLIC_VALUES})
        self.assertEqual(payload["defaults"]["topLevelName"], "tuturuuu-marketing")

    def test_production_refuses_a_missing_public_value(self):
        for name in PUBLIC_VALUES:
            values = {key: value for key, value in PUBLIC_VALUES.items() if key != name}
            completed = contract("production", values)
            self.assertNotEqual(completed.returncode, 0)
            self.assertIn(name, completed.stderr)

    def test_production_refuses_noindex_env(self):
        completed = contract("production", {"TUTURUUU_NOINDEX": "1"})
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("TUTURUUU_NOINDEX=1", completed.stderr)

    def test_unknown_profile_is_refused(self):
        completed = contract("prod")
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("Unknown marketing native profile", completed.stderr)

    def test_source_sha_channel_rejects_generic_fallback(self):
        env = os.environ.copy()
        env["APPS_SOURCE_SHA"] = SHA
        env.pop("MARKETING_SOURCE_SHA", None)
        env["VITE_MARKETING_NATIVE_PROFILE"] = "production"
        completed = subprocess.run(
            [sys.executable, str(SCRIPT), "seal", "/nonexistent", "--receipt", "/tmp/unused.json"],
            cwd=ROOT,
            env=env,
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(completed.returncode, 0)


if __name__ == "__main__":
    unittest.main()
