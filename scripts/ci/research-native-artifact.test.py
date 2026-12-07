"""The Research wrapper admits the assets binding only; no app build needed."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("research-native-artifact.py")
spec = importlib.util.spec_from_file_location("research_artifact", SCRIPT)
wrapper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wrapper)
artifact = wrapper.artifact
base_spec = importlib.util.spec_from_file_location("research_artifact_base", SCRIPT.with_name("apps-native-artifact.py"))
base = importlib.util.module_from_spec(base_spec)
base_spec.loader.exec_module(base)


class ResearchArtifactTest(unittest.TestCase):
    def fixture(self):
        temporary = tempfile.TemporaryDirectory(prefix="research-output-fixture-")
        self.addCleanup(temporary.cleanup)
        app = Path(temporary.name)
        for directory in ("dist/native", "dist/client/assets", Path(artifact.REDIRECT).parent):
            (app / directory).mkdir(parents=True)
        (app / "dist/client/assets/entry.js").write_text("export const hydrated = true")
        (app / "dist/native/index.js").write_text("export default {fetch(){return new Response('fixture')}}")
        metadata = str(app / ".void-wrangler.jsonc")
        config = {
            **copy.deepcopy(artifact.IDENTITY),
            **copy.deepcopy(artifact.NORMALIZED_DEFAULTS),
            "configPath": metadata,
            "userConfigPath": metadata,
            "main": "index.js",
            "assets": {"binding": "ASSETS", "directory": "../client", "run_worker_first": True, "not_found_handling": "none"},
        }
        self.save(app, config)
        return app, config

    def save(self, app, config):
        (app / "dist/native/config.json").write_text(json.dumps(config))
        (app / artifact.REDIRECT).write_text(json.dumps({"configPath": "../../dist/native/config.json", "auxiliaryWorkers": []}))

    def test_identity_matches_the_source_config(self):
        self.assertEqual(artifact.IDENTITY["name"], "tuturuuu-research")
        self.assertEqual(artifact.IDENTITY["compatibility_date"], "2026-10-19")
        self.assertEqual(artifact.IDENTITY["compatibility_flags"], ["nodejs_compat", "global_fetch_strictly_public"])
        self.assertIs(artifact.IDENTITY["workers_dev"], False)
        self.assertEqual(artifact.IDENTITY["vars"], {"TUTURUUU_NOINDEX": "1"})
        self.assertEqual(artifact.NORMALIZED_DEFAULTS["topLevelName"], "tuturuuu-research")
        self.assertIs(artifact.NORMALIZED_DEFAULTS["preview_urls"], False)
        self.assertEqual(artifact.RECEIPT, "research-native-artifact.json")
        self.assertEqual(artifact.PUBLIC_FILES, ())
        source = (Path(__file__).parents[2] / "apps/research/void.config.ts").read_text()
        for needle in ("name: 'tuturuuu-research'", "compatibility_date: '2026-10-19'", "workers_dev: false", "preview_urls: false"):
            self.assertIn(needle, source)

    def test_contract_differs_from_the_shared_baseline_only_by_identity(self):
        # Every binding family keeps the shared empty default: a wrapper that
        # admits any service, storage, queue or compute binding fails here.
        self.assertEqual(artifact.NORMALIZED_DEFAULTS, {
            **base.NORMALIZED_DEFAULTS,
            "topLevelName": "tuturuuu-research",
            "preview_urls": False,
        })
        self.assertEqual(artifact.IDENTITY, {
            "name": "tuturuuu-research",
            "compatibility_date": "2026-10-19",
            "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
            "workers_dev": False,
            "observability": {"enabled": True, "head_sampling_rate": 0.05},
            "vars": {"TUTURUUU_NOINDEX": "1"},
        })
        self.assertEqual(artifact.ASSET_POLICY, base.ASSET_POLICY)

    def test_assets_only_output_passes(self):
        app, _ = self.fixture()
        artifact.validate_output(app)

    def test_every_other_binding_is_refused(self):
        bindings = {
            "services": [{"binding": "WEB", "service": "tuturuuu-web"}],
            "d1_databases": [{"binding": "DB", "database_name": "research-control", "database_id": "x"}],
            "r2_buckets": [{"binding": "FILES", "bucket_name": "research"}],
            "kv_namespaces": [{"binding": "KV", "id": "x"}],
            "queues": {"producers": [{"binding": "Q", "queue": "research"}], "consumers": []},
            "vectorize": [{"binding": "VEC", "index_name": "research"}],
            "durable_objects": {"bindings": [{"name": "ROOM", "class_name": "Room"}]},
            "hyperdrive": [{"binding": "HD", "id": "x"}],
        }
        for key, value in bindings.items():
            with self.subTest(binding=key):
                app, config = self.fixture()
                self.save(app, {**config, key: value})
                with self.assertRaisesRegex(ValueError, "contract drift: " + key):
                    artifact.validate_output(app)

    def test_unreviewed_fields_and_public_reach_are_refused(self):
        for key, value, message in (
            ("ai", {"binding": "AI"}, "unreviewed emitted config field"),
            ("routes", [{"pattern": "tuturuuu.com/research*", "zone_name": "tuturuuu.com"}], "unreviewed emitted config field"),
            ("workers_dev", True, "contract drift: workers_dev"),
            ("preview_urls", True, "contract drift: preview_urls"),
            ("vars", {"TUTURUUU_NOINDEX": "0"}, "contract drift: vars"),
        ):
            with self.subTest(field=key):
                app, config = self.fixture()
                self.save(app, {**config, key: value})
                with self.assertRaisesRegex(ValueError, message):
                    artifact.validate_output(app)

    def test_binding_inventory_is_the_sr4_list(self):
        inventory = json.loads(SCRIPT.with_name("research-worker-bindings.json").read_text())
        self.assertEqual(inventory["worker"], "tuturuuu-research")
        self.assertEqual(
            [(b["name"], b["type"], b["source"]) for b in inventory["bindings"]],
            [
                ("ASSETS", "assets", "emitted"),
                ("TUTURUUU_NOINDEX", "plain_text", "emitted"),
                ("NEXT_PUBLIC_SUPABASE_URL", "secret_text", "provisioned"),
                ("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "secret_text", "provisioned"),
                ("SUPABASE_SECRET_KEY", "secret_text", "provisioned"),
                ("CF_VERSION_METADATA", "version_metadata", "stamped"),
            ],
        )
        self.assertEqual(wrapper.STAMPED_BINDINGS, ("CF_VERSION_METADATA",))
        self.assertEqual(wrapper.PROVISIONED_SECRETS, ("NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"))
        self.assertEqual(wrapper.EMITTED_VARS, artifact.IDENTITY["vars"])
        self.assertIs(artifact.validate_output, wrapper.validate_output)

    def test_a_provisioned_secret_never_ships_in_the_emitted_config(self):
        for name in wrapper.PROVISIONED_SECRETS:
            for key, value in (
                ("vars", {"TUTURUUU_NOINDEX": "1", name: "x"}),
                ("define", {"process.env." + name: '"x"'}),
                ("secrets", {"required": [name]}),
            ):
                with self.subTest(secret=name, field=key):
                    app, config = self.fixture()
                    self.save(app, {**config, key: value})
                    with self.assertRaisesRegex(ValueError, "provisioned secret named in emitted config: " + name):
                        artifact.validate_output(app)

    def test_the_stamped_binding_never_ships_in_the_emitted_config(self):
        for key, value in (
            ("version_metadata", {"binding": "CF_VERSION_METADATA"}),
            ("unsafe", {"bindings": [{"name": "CF_VERSION_METADATA", "type": "version_metadata"}]}),
            ("vars", {"TUTURUUU_NOINDEX": "1", "CF_VERSION_METADATA": "x"}),
        ):
            with self.subTest(field=key):
                app, config = self.fixture()
                self.save(app, {**config, key: value})
                with self.assertRaisesRegex(ValueError, "stamped binding named in emitted config: CF_VERSION_METADATA"):
                    artifact.validate_output(app)


if __name__ == "__main__":
    unittest.main()
