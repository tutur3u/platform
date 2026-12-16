"""The cms seal accepts only the bindings and text vars void.config.ts declares."""
import importlib.util
import json
import os
import re
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location("cms_artifact", HERE / "cms-native-artifact.py")
wrapper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wrapper)
artifact = wrapper.load()
base_spec = importlib.util.spec_from_file_location("apps_artifact_for_cms", HERE / "apps-native-artifact.py")
base = importlib.util.module_from_spec(base_spec)
base_spec.loader.exec_module(base)
EXACT = [
    {
        "binding": "ABUSE_GUARD",
        "service": "tuturuuu-abuse-guard",
        "entrypoint": "AbuseGuardEntrypoint",
    },
]


RUNTIME_VARS = (
    "ABUSE_GUARD_FAMILIES",
    "NEXT_PUBLIC_APP_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_WEB_APP_URL",
)


def production_artifact():
    names = ("VITE_CMS_NATIVE_PROFILE", "NEXT_PUBLIC_SUPABASE_URL")
    previous = {name: os.environ.get(name) for name in names}
    os.environ["VITE_CMS_NATIVE_PROFILE"] = "production"
    os.environ.pop("NEXT_PUBLIC_SUPABASE_URL", None)
    try:
        spec = importlib.util.spec_from_file_location("cms_artifact_production", HERE / "cms-native-artifact.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module, module.load()
    finally:
        for name, value in previous.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value


class CmsServiceSealTest(unittest.TestCase):
    def fixture(self, services, sealed=None, vars_=None):
        sealed = sealed or artifact
        temporary = tempfile.TemporaryDirectory(prefix="cms-output-fixture-")
        self.addCleanup(temporary.cleanup)
        app = Path(temporary.name)
        for directory in ("dist/native", "dist/client", ".wrangler/deploy", "public"):
            (app / directory).mkdir(parents=True)
        for name in wrapper.PUBLIC_FILES:
            (app / "public" / name).write_bytes(b"source " + name.encode())
            (app / "dist/client" / name).write_bytes(b"source " + name.encode())
        (app / "dist/native/index.js").write_text("export default {fetch(){return new Response('fixture')}}")
        config = {
            **sealed.IDENTITY,
            **sealed.NORMALIZED_DEFAULTS,
            "services": services,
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
        if vars_ is not None:
            config["vars"] = vars_
        (app / "dist/native/wrangler.json").write_text(json.dumps(config))
        (app / base.REDIRECT).write_text(json.dumps({
            "configPath": "../../dist/native/wrangler.json",
            "auxiliaryWorkers": [],
        }))
        return app

    def test_exact_declared_service_passes(self):
        self.assertEqual(base.NORMALIZED_DEFAULTS["services"], [])
        self.assertEqual(artifact.NORMALIZED_DEFAULTS["services"], EXACT)
        source = (HERE.parents[1] / "apps/cms/void.config.ts").read_text()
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

    def test_production_seal_carries_every_runtime_var(self):
        wrapper_production, sealed = production_artifact()
        vars_ = sealed.IDENTITY["vars"]
        for name in RUNTIME_VARS:
            self.assertTrue(vars_.get(name), name)
        self.assertEqual(vars_["NEXT_PUBLIC_WEB_APP_URL"], "https://tuturuuu.com")
        self.assertEqual(vars_["NEXT_PUBLIC_APP_URL"], "https://cms.tuturuuu.com")
        self.assertRegex(vars_["NEXT_PUBLIC_SUPABASE_URL"], r"^https://[a-z0-9]+\.supabase\.co$")
        source = (HERE.parents[1] / "apps/cms/void.config.ts").read_text()
        for name, value in vars_.items():
            self.assertRegex(source, re.escape(name) + r": '" + re.escape(value) + "'|" + re.escape(name) + ": PRODUCTION_SUPABASE_URL")
        self.assertIn("'" + wrapper_production.PRODUCTION_SUPABASE_URL + "'", source)
        self.assertEqual(artifact.IDENTITY["vars"]["ABUSE_GUARD_FAMILIES"], "proxy")
        self.fixture_validates(sealed, vars_)

    def fixture_validates(self, sealed, vars_):
        sealed.validate_output(self.fixture(json.loads(json.dumps(EXACT)), sealed, dict(vars_)))

    def test_production_seal_rejects_a_missing_runtime_var(self):
        _, sealed = production_artifact()
        for name in RUNTIME_VARS:
            with self.subTest(name=name):
                vars_ = {k: v for k, v in sealed.IDENTITY["vars"].items() if k != name}
                with self.assertRaisesRegex(ValueError, "contract drift: vars"):
                    self.fixture_validates(sealed, vars_)

    def test_production_build_project_must_match_the_sealed_var(self):
        wrapper_production, _ = production_artifact()
        previous = os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
        os.environ["NEXT_PUBLIC_SUPABASE_URL"] = "https://other.supabase.co"
        try:
            with self.assertRaisesRegex(ValueError, "differs from the sealed runtime var"):
                wrapper_production.expected_vars("production")
        finally:
            if previous is None:
                os.environ.pop("NEXT_PUBLIC_SUPABASE_URL", None)
            else:
                os.environ["NEXT_PUBLIC_SUPABASE_URL"] = previous


if __name__ == "__main__":
    unittest.main()
