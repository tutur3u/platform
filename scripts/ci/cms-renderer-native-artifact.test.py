"""Regression tests for scripts/ci/cms-renderer-native-artifact.py."""

from __future__ import annotations

import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("cms-renderer-native-artifact.py")
SPEC = importlib.util.spec_from_file_location("cms_renderer_native_artifact", SCRIPT)
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


def make_fixture(root: Path, *, worker: str, overrides: dict | None = None):
    app = root / "apps" / "cms-renderer"
    base = MOD.load_module("production" if worker == "tuturuuu-cms-renderer" else "staging")
    dist_server = app / "dist" / "server"
    dist_client = app / "dist" / "client"
    (app / Path(base.REDIRECT).parent).mkdir(parents=True)
    dist_server.mkdir(parents=True)
    dist_client.mkdir(parents=True)
    (dist_server / "index.js").write_text("export default { fetch() { return new Response('ok'); } };\n")
    (dist_client / "app.js").write_text("console.log('ok');\n")
    producer_tool = Path(base.REDIRECT).parts[0].lstrip(".")
    void_config = str((app / f".void-{producer_tool}.jsonc").resolve())
    config = {
        **base.IDENTITY,
        **base.NORMALIZED_DEFAULTS,
        "configPath": void_config,
        "userConfigPath": void_config,
        "main": "./index.js",
        "assets": {
            "binding": "ASSETS",
            "directory": "../client",
            "not_found_handling": "none",
            "run_worker_first": True,
        },
        **(overrides or {}),
    }
    (dist_server / "config.json").write_text(json.dumps(config, indent=2) + "\n")
    (app / base.REDIRECT).write_text(
        json.dumps({"configPath": "../../dist/server/config.json", "auxiliaryWorkers": []}) + "\n"
    )
    return app


class CmsRendererNativeArtifactTests(unittest.TestCase):
    def test_accepts_production_and_staging_profiles(self):
        for profile, worker in (
            ("staging", "tuturuuu-cms-renderer-staging"),
            ("production", "tuturuuu-cms-renderer"),
        ):
            with tempfile.TemporaryDirectory() as tmp:
                app = make_fixture(Path(tmp), worker=worker)
                module = MOD.load_module(profile)
                result = module.validate_output(app)
                self.assertEqual(result["config"], (app / "dist/server/config.json").resolve())

    def test_rejects_unknown_profile(self):
        with self.assertRaisesRegex(ValueError, "Unknown CMS renderer native profile"):
            MOD.load_module("preview")

    def test_rejects_routes_or_workers_dev(self):
        for overrides, msg in (
            ({"workers_dev": True}, "emitted source/normalizer contract drift: workers_dev"),
            ({"preview_urls": True}, "emitted source/normalizer contract drift: preview_urls"),
            ({"routes": [{"pattern": "cms-renderer.tuturuuu.com/*"}]}, "unreviewed emitted config field"),
        ):
            with tempfile.TemporaryDirectory() as tmp:
                app = make_fixture(Path(tmp), worker="tuturuuu-cms-renderer", overrides=overrides)
                module = MOD.load_module("production")
                with self.assertRaisesRegex(ValueError, msg):
                    module.validate_output(app)

    def test_rejects_provisioned_secret_or_site_binding_in_emitted_config(self):
        for forbidden in MOD.FORBIDDEN_EMITTED_NAMES:
            with tempfile.TemporaryDirectory() as tmp:
                app = make_fixture(
                    Path(tmp),
                    worker="tuturuuu-cms-renderer",
                    overrides={"vars": {forbidden: "fixture"}},
                )
                module = MOD.load_module("production")
                with self.assertRaisesRegex(ValueError, f"provisioned binding named in emitted config: {forbidden}"):
                    module.validate_output(app)


if __name__ == "__main__":
    unittest.main()
