"""The rewise seal accepts only the service binding void.config.ts declares."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location("rewise_artifact", HERE / "rewise-native-artifact.py")
wrapper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wrapper)
artifact = wrapper.load()
base_spec = importlib.util.spec_from_file_location("apps_artifact_for_rewise", HERE / "apps-native-artifact.py")
base = importlib.util.module_from_spec(base_spec)
base_spec.loader.exec_module(base)
EXACT = [
    {
        "binding": "ABUSE_GUARD",
        "service": "tuturuuu-abuse-guard",
        "entrypoint": "AbuseGuardEntrypoint",
    },
]


class RewiseServiceSealTest(unittest.TestCase):
    def fixture(
        self,
        services,
        emitted_vars=None,
        target_artifact=artifact,
        target_wrapper=wrapper,
    ):
        temporary = tempfile.TemporaryDirectory(prefix="rewise-output-fixture-")
        self.addCleanup(temporary.cleanup)
        app = Path(temporary.name)
        for directory in ("dist/native", "dist/client", ".wrangler/deploy", "public"):
            (app / directory).mkdir(parents=True)
        for name in target_wrapper.PUBLIC_FILES:
            (app / "public" / name).write_bytes(b"source " + name.encode())
            (app / "dist/client" / name).write_bytes(b"source " + name.encode())
        (app / "dist/native/index.js").write_text("export default {fetch(){return new Response('fixture')}}")
        config = {
            **target_artifact.IDENTITY,
            **target_artifact.NORMALIZED_DEFAULTS,
            "services": services,
            **({} if emitted_vars is None else {"vars": emitted_vars}),
            "configPath": str(app / ".void-wrangler.jsonc"),
            "userConfigPath": str(app / ".void-wrangler.jsonc"),
            "main": "index.js",
            "assets": {
                "binding": "ASSETS",
                "directory": "../client",
                "run_worker_first": True,
                "not_found_handling": "none",
            },
        }
        (app / "dist/native/wrangler.json").write_text(json.dumps(config))
        (app / base.REDIRECT).write_text(json.dumps({
            "configPath": "../../dist/native/wrangler.json",
            "auxiliaryWorkers": [],
        }))
        return app

    def test_exact_declared_service_passes(self):
        self.assertEqual(base.NORMALIZED_DEFAULTS["services"], [])
        self.assertEqual(artifact.NORMALIZED_DEFAULTS["services"], EXACT)
        source = (HERE.parents[1] / "apps/rewise/void.config.ts").read_text()
        self.assertIn("binding: 'ABUSE_GUARD'", source)
        self.assertIn("service: 'tuturuuu-abuse-guard'", source)
        self.assertIn("entrypoint: 'AbuseGuardEntrypoint'", source)
        artifact.validate_output(self.fixture(json.loads(json.dumps(EXACT))))

    def test_missing_extra_and_renamed_service_is_rejected(self):
        exact = EXACT[0]
        cases = [
            [],
            [*EXACT, {"binding": "OTHER", "service": "other"}],
            [{**exact, "binding": "RENAMED"}],
            [{**exact, "service": "tuturuuu-other"}],
            [{**exact, "entrypoint": "OtherEntrypoint"}],
            [{k: v for k, v in exact.items() if k != "entrypoint"}],
        ]
        for services in cases:
            with self.subTest(services=services):
                with self.assertRaisesRegex(ValueError, "contract drift: services"):
                    artifact.validate_output(self.fixture(services))

    def test_byok_rollout_flag_matches_the_emitted_var(self):
        source = (HERE.parents[1] / "apps/rewise/void.config.ts").read_text()
        self.assertIn("process.env.AI_BYOK_ENABLED === 'true' ? 'true' : 'false'", source)
        for value, expected in ((None, "false"), ("false", "false"), ("1", "false"), ("true", "true")):
            with self.subTest(value=value):
                env = {k: v for k, v in os.environ.items() if k != "AI_BYOK_ENABLED"}
                if value is not None:
                    env["AI_BYOK_ENABLED"] = value
                with mock.patch.dict(os.environ, env, clear=True):
                    state = wrapper.load()
                self.assertEqual(state.IDENTITY["vars"]["AI_BYOK_ENABLED"], expected)

    def test_missing_or_flipped_byok_var_is_rejected(self):
        vars_ = artifact.IDENTITY["vars"]
        flipped = "false" if vars_["AI_BYOK_ENABLED"] == "true" else "true"
        cases = [
            {k: v for k, v in vars_.items() if k != "AI_BYOK_ENABLED"},
            {**vars_, "AI_BYOK_ENABLED": flipped},
        ]
        for emitted in cases:
            with self.subTest(emitted=emitted):
                app = self.fixture(json.loads(json.dumps(EXACT)), emitted)
                with self.assertRaisesRegex(ValueError, "contract drift: vars"):
                    artifact.validate_output(app)

    def test_production_profile_requires_abuse_guard_families_proxy(self):
        self.assertNotIn("ABUSE_GUARD_FAMILIES", artifact.IDENTITY["vars"])
        source = (HERE.parents[1] / "apps/rewise/void.config.ts").read_text()
        self.assertIn("ABUSE_GUARD_FAMILIES: 'proxy'", source)
        with mock.patch.dict(
            os.environ, {"VITE_REWISE_NATIVE_PROFILE": "production"}, clear=False
        ):
            prod_spec = importlib.util.spec_from_file_location(
                "rewise_artifact_prod", HERE / "rewise-native-artifact.py"
            )
            prod_wrapper = importlib.util.module_from_spec(prod_spec)
            prod_spec.loader.exec_module(prod_wrapper)
            prod = prod_wrapper.load()
        self.assertEqual(prod.IDENTITY["vars"]["ABUSE_GUARD_FAMILIES"], "proxy")
        prod_vars = prod.IDENTITY["vars"]
        for emitted in (
            {k: v for k, v in prod_vars.items() if k != "ABUSE_GUARD_FAMILIES"},
            {**prod_vars, "ABUSE_GUARD_FAMILIES": "all"},
        ):
            with self.subTest(emitted=emitted):
                app = self.fixture(
                    json.loads(json.dumps(EXACT)),
                    emitted,
                    target_artifact=prod,
                    target_wrapper=prod_wrapper,
                )
                with self.assertRaisesRegex(ValueError, "contract drift: vars"):
                    prod.validate_output(app)


if __name__ == "__main__":
    unittest.main()
