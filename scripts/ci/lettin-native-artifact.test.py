import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("lettin-native-artifact.py")
APPS_TEST = Path(__file__).with_name("apps-native-artifact.test.py")
SHA = "a" * 40


def load_apps_test():
    spec = importlib.util.spec_from_file_location("apps_native_artifact_test", APPS_TEST)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def load_module(profile="staging"):
    prev_profile = os.environ.get("VITE_LETTIN_NATIVE_PROFILE")
    prev_noindex = os.environ.get("TUTURUUU_NOINDEX")
    os.environ["VITE_LETTIN_NATIVE_PROFILE"] = profile
    os.environ.pop("TUTURUUU_NOINDEX", None)
    try:
        spec = importlib.util.spec_from_file_location(
            f"lettin_native_artifact_{profile}", SCRIPT
        )
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod
    finally:
        if prev_profile is None:
            os.environ.pop("VITE_LETTIN_NATIVE_PROFILE", None)
        else:
            os.environ["VITE_LETTIN_NATIVE_PROFILE"] = prev_profile
        if prev_noindex is None:
            os.environ.pop("TUTURUUU_NOINDEX", None)
        else:
            os.environ["TUTURUUU_NOINDEX"] = prev_noindex


class LettinNativeArtifactTest(unittest.TestCase):
    def make_fixture(self, mod, overrides=None):
        apps_test = load_apps_test().ArtifactTest()
        apps_test.addCleanup = self.addCleanup
        app, config, pointer = apps_test.fixture()
        base = mod.load()
        config.update(base.IDENTITY)
        config.update(base.NORMALIZED_DEFAULTS)
        if overrides:
            config.update(overrides)
        apps_test.save(app, config, pointer)
        return app, base

    def test_staging_and_production_profiles_seal_and_restore(self):
        for profile, expected_worker, expected_noindex in (
            ("staging", "tuturuuu-lettin-vite-staging", "1"),
            ("production", "tuturuuu-lettin", "0"),
        ):
            with self.subTest(profile=profile):
                mod = load_module(profile)
                self.assertEqual(mod.WORKER, expected_worker)
                app, base = self.make_fixture(mod)
                receipt = base.sealed_receipt(app, SHA, {})
                self.assertEqual(receipt["worker"], expected_worker)
                self.assertEqual(
                    base.IDENTITY["vars"]["TUTURUUU_NOINDEX"], expected_noindex
                )
                with tempfile.TemporaryDirectory() as tmp:
                    receipt_path = Path(tmp) / "receipt.json"
                    archive_path = Path(tmp) / "artifact.tar.gz"
                    receipt_path.write_text(json.dumps(receipt))
                    base.pack(app, receipt_path, archive_path, SHA)

                    restored = Path(tmp) / "restored"
                    restored.mkdir()
                    for name in mod.PUBLIC_FILES:
                        (restored / "public").mkdir(exist_ok=True)
                        (restored / "public" / name).write_bytes(
                            (app / "public" / name).read_bytes()
                        )
                    restored_receipt = Path(tmp) / "restored.json"
                    base.restore(restored, archive_path, restored_receipt, SHA)
                    base.verify(restored, json.loads(restored_receipt.read_text()), SHA)

    def test_rejects_retired_opennext_r2_cache_binding(self):
        mod = load_module("production")
        app, base = self.make_fixture(
            mod,
            {
                "r2_buckets": [
                    {"binding": "LETTIN_MEDIA", "bucket_name": "tuturuuu-lettin-media"},
                    {
                        "binding": "NEXT_INC_CACHE_R2_BUCKET",
                        "bucket_name": "tuturuuu-lettin-cache",
                    },
                ]
            },
        )
        with self.assertRaisesRegex(ValueError, "NEXT_INC_CACHE_R2_BUCKET"):
            base.validate_output(app)

    def test_rejects_routes_and_provisioned_secrets(self):
        mod = load_module("production")
        app, base = self.make_fixture(
            mod,
            {"routes": [{"pattern": "lettin.tuturuuu.com", "custom_domain": True}]},
        )
        with self.assertRaisesRegex(ValueError, "unreviewed emitted config field"):
            base.validate_output(app)

        app, base = self.make_fixture(
            mod,
            {
                "vars": {
                    "NEXT_PUBLIC_APP_URL": "https://lettin.tuturuuu.com",
                    "NEXT_PUBLIC_WEB_APP_URL": "https://tuturuuu.com",
                    "TUTURUUU_NOINDEX": "0",
                    "SUPABASE_SECRET_KEY": "leaked",
                }
            },
        )
        with self.assertRaisesRegex(ValueError, "SUPABASE_SECRET_KEY"):
            base.validate_output(app)

    def test_rejects_production_profile_with_noindex(self):
        prev_profile = os.environ.get("VITE_LETTIN_NATIVE_PROFILE")
        prev_noindex = os.environ.get("TUTURUUU_NOINDEX")
        os.environ["VITE_LETTIN_NATIVE_PROFILE"] = "production"
        os.environ["TUTURUUU_NOINDEX"] = "1"
        try:
            spec = importlib.util.spec_from_file_location(
                "lettin_native_artifact_bad", SCRIPT
            )
            mod = importlib.util.module_from_spec(spec)
            with self.assertRaisesRegex(ValueError, "TUTURUUU_NOINDEX=1"):
                spec.loader.exec_module(mod)
        finally:
            if prev_profile is None:
                os.environ.pop("VITE_LETTIN_NATIVE_PROFILE", None)
            else:
                os.environ["VITE_LETTIN_NATIVE_PROFILE"] = prev_profile
            if prev_noindex is None:
                os.environ.pop("TUTURUUU_NOINDEX", None)
            else:
                os.environ["TUTURUUU_NOINDEX"] = prev_noindex


if __name__ == "__main__":
    unittest.main()
