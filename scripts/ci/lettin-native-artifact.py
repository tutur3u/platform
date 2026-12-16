"""Validate and preserve the lettin native artifact; never deploy.

Reuses the reviewed Apps seal/restore implementation with this app's Worker
identity, D1/R2 bindings (LETTIN_DB and LETTIN_MEDIA only; no OpenNext R2
incremental cache), public files and source-SHA channel. The production profile
is route-free: `tuturuuu-lettin`, `workers_dev` false, `preview_urls` false,
`TUTURUUU_NOINDEX=0`, and no `routes`.
"""
import importlib.util
import os
from pathlib import Path

PROFILE = os.environ.get("VITE_LETTIN_NATIVE_PROFILE", "staging")
if PROFILE not in ("staging", "production"):
    raise ValueError("Unknown lettin native profile")
if PROFILE == "production" and os.environ.get("TUTURUUU_NOINDEX") == "1":
    raise ValueError("Production lettin build must not set TUTURUUU_NOINDEX=1")

WORKER = (
    "tuturuuu-lettin"
    if PROFILE == "production"
    else "tuturuuu-lettin-vite-staging"
)
PUBLIC_FILES = (
    "robots.txt",
    "sitemap.xml",
)
PROVISIONED_SECRETS = (
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SECRET_KEY",
    "TUTURUUU_APP_COORDINATION_SECRET",
    "APP_COORDINATION_TOKEN_SECRET",
)
STAMPED_BINDINGS = ("CF_VERSION_METADATA",)
FORBIDDEN_BINDINGS = ("NEXT_INC_CACHE_R2_BUCKET", "WORKER_SELF_REFERENCE")
D1_DATABASES = [
    {
        "binding": "LETTIN_DB",
        "database_name": "tuturuuu-lettin",
        "database_id": "f03b16a0-6699-4f32-85a8-9a42e0d86c17",
        "migrations_dir": "../../migrations",
    }
]
R2_BUCKETS = [
    {
        "binding": "LETTIN_MEDIA",
        "bucket_name": "tuturuuu-lettin-media",
    }
]


def load():
    path = Path(__file__).with_name("apps-native-artifact.py")
    spec = importlib.util.spec_from_file_location("lettin_native_artifact_base", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.IDENTITY = {
        **module.IDENTITY,
        "name": WORKER,
        "vars": {
            "NEXT_PUBLIC_APP_URL": "https://lettin.tuturuuu.com",
            "NEXT_PUBLIC_WEB_APP_URL": "https://tuturuuu.com",
            "TUTURUUU_NOINDEX": "0" if PROFILE == "production" else "1",
        },
        "compatibility_date": "2026-10-12",
        "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
        "workers_dev": False,
        "preview_urls": False,
    }
    module.NORMALIZED_DEFAULTS = {
        **module.NORMALIZED_DEFAULTS,
        "topLevelName": WORKER,
        "d1_databases": D1_DATABASES,
        "r2_buckets": R2_BUCKETS,
    }
    module.RECEIPT = "lettin-native-artifact.json"
    module.PUBLIC_FILES = PUBLIC_FILES
    base_validate_output = module.validate_output

    def validate_output(directory, source=None):
        app = Path(directory).resolve()
        pointer = module.selected_redirect(app)
        redirect = module.read_json(pointer)
        if isinstance(redirect, dict) and isinstance(redirect.get("configPath"), str):
            dist = module.contained(app, app / "dist")
            config_path = module.emitted_path(
                dist, (app / module.REDIRECT).parent, redirect["configPath"]
            )
            emitted = config_path.read_text() if config_path.is_file() else ""
            for name in PROVISIONED_SECRETS:
                module.require(
                    name not in emitted,
                    "provisioned secret named in emitted config: " + name,
                )
            for name in STAMPED_BINDINGS:
                module.require(
                    name not in emitted,
                    "stamped binding named in emitted config: " + name,
                )
            for name in FORBIDDEN_BINDINGS:
                module.require(
                    name not in emitted,
                    "retired OpenNext binding named in emitted config: " + name,
                )
        return base_validate_output(directory, source)

    module.validate_output = validate_output
    return module


def main():
    # The shared CLI reads its exact source from APPS_SOURCE_SHA.
    if "LETTIN_SOURCE_SHA" in os.environ:
        os.environ["APPS_SOURCE_SHA"] = os.environ["LETTIN_SOURCE_SHA"]
    else:
        os.environ.pop("APPS_SOURCE_SHA", None)
    load().main()


if __name__ == "__main__":
    main()
