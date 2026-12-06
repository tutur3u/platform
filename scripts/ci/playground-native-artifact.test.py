"""The playground seal accepts only the service binding and CPU cap void.config.ts declares."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).parent
ROOT = HERE.parents[1]
os.environ["PLAYGROUND_SOURCE_SHA"] = "a" * 40
spec = importlib.util.spec_from_file_location("playground_artifact", HERE / "playground-native-artifact.py")
wrapper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wrapper)
artifact = wrapper.load()
base_spec = importlib.util.spec_from_file_location("apps_artifact_for_playground", HERE / "apps-native-artifact.py")
base = importlib.util.module_from_spec(base_spec)
base_spec.loader.exec_module(base)
SERVICES = [
    {
        "binding": "ABUSE_GUARD",
        "service": "tuturuuu-abuse-guard",
        "entrypoint": "AbuseGuardEntrypoint",
    },
]
LIMITS = {"cpu_ms": 50}
OMIT = object()
EMITTED = "dist/native/wrangler.json"
USER_CONFIG = ".void-wrangler.jsonc"


class PlaygroundEmittedConfigTest(unittest.TestCase):
    def fixture(self, services, limits):
        temporary = tempfile.TemporaryDirectory(prefix="playground-output-fixture-")
        self.addCleanup(temporary.cleanup)
        app = Path(temporary.name)
        for directory in ("dist/native", "dist/client", str(Path(base.REDIRECT).parent), "public"):
            (app / directory).mkdir(parents=True)
        for name in wrapper.PUBLIC_FILES:
            (app / "public" / name).write_bytes(b"source " + name.encode())
            (app / "dist/client" / name).write_bytes(b"source " + name.encode())
        (app / "dist/native/index.js").write_text("export default {fetch(){return new Response('fixture')}}")
        config = {
            **artifact.IDENTITY,
            **artifact.NORMALIZED_DEFAULTS,
            "services": services,
            "configPath": str(app / USER_CONFIG),
            "userConfigPath": str(app / USER_CONFIG),
            "main": "index.js",
            "assets": {
                "binding": "ASSETS",
                "directory": "../client",
                "run_worker_first": True,
                "not_found_handling": "none",
            },
        }
        if limits is OMIT:
            config.pop("limits", None)
        else:
            config["limits"] = limits
        (app / EMITTED).write_text(json.dumps(config))
        (app / base.REDIRECT).write_text(json.dumps({
            "configPath": f"../../{EMITTED}",
            "auxiliaryWorkers": [],
        }))
        return app

    def test_declared_service_and_cpu_cap_pass(self):
        self.assertEqual(base.NORMALIZED_DEFAULTS["services"], [])
        self.assertNotIn("limits", base.IDENTITY)
        self.assertEqual(artifact.NORMALIZED_DEFAULTS["services"], SERVICES)
        self.assertEqual(artifact.IDENTITY["limits"], LIMITS)
        config = (ROOT / "apps/playground/void.config.ts").read_text()
        self.assertIn("services: [{ ...STAFF_GUARD_SERVICE }]", config)
        self.assertIn("limits: { cpu_ms: 50 }", config)
        profile = (ROOT / "apps/playground/cloudflare/deployment-profile.mjs").read_text()
        self.assertIn("binding: 'ABUSE_GUARD'", profile)
        self.assertIn("service: 'tuturuuu-abuse-guard'", profile)
        self.assertIn("entrypoint: 'AbuseGuardEntrypoint'", profile)
        artifact.validate_output(self.fixture(json.loads(json.dumps(SERVICES)), dict(LIMITS)))

    def test_other_services_are_rejected(self):
        exact = SERVICES[0]
        cases = [
            [],
            [*SERVICES, {"binding": "OTHER", "service": "other"}],
            [{**exact, "binding": "RENAMED"}],
            [{**exact, "service": "tuturuuu-other"}],
            [{**exact, "entrypoint": "OtherEntrypoint"}],
            [{k: v for k, v in exact.items() if k != "entrypoint"}],
        ]
        for services in cases:
            with self.subTest(services=services):
                with self.assertRaisesRegex(ValueError, "contract drift: services"):
                    artifact.validate_output(self.fixture(services, dict(LIMITS)))

    def test_other_cpu_limits_are_rejected(self):
        for limits in ({"cpu_ms": 30000}, {}, {"cpu_ms": 50, "subrequests": 1000}):
            with self.subTest(limits=limits):
                with self.assertRaisesRegex(ValueError, "contract drift: limits"):
                    artifact.validate_output(self.fixture(SERVICES, limits))
        with self.assertRaisesRegex(ValueError, "missing normalized output field"):
            artifact.validate_output(self.fixture(SERVICES, OMIT))


if __name__ == "__main__":
    unittest.main()
