"""Validate and seal the route-free CMS renderer Worker without publication."""

import importlib.util
import os
from pathlib import Path

EXPECTED_RATELIMITS = [
    {
        "name": "CMS_PURGE_RATE_LIMITER",
        "namespace_id": "7410004",
        "simple": {"limit": 30, "period": 60},
    }
]
# Provisioned runtime secrets/vars that may never appear in emitted config.
FORBIDDEN_EMITTED_NAMES = (
    "CMS_SITES",
    "CMS_DELIVERY_ORIGIN",
    "CMS_HTML_CACHE_GENERATION",
    "CMS_PURGE_TOKENS",
    "CF_VERSION_METADATA",
)


def load_module(profile=None):
    selected = profile if profile is not None else os.environ.get("VITE_CMS_RENDERER_NATIVE_PROFILE", "staging")
    if selected not in ("staging", "production"):
        raise ValueError("Unknown CMS renderer native profile")
    worker = "tuturuuu-cms-renderer" if selected == "production" else "tuturuuu-cms-renderer-staging"

    path = Path(__file__).with_name("apps-native-artifact.py")
    spec = importlib.util.spec_from_file_location("cms_renderer_native_artifact_base", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.IDENTITY = {
        **module.IDENTITY,
        "name": worker,
        "compatibility_date": "2026-10-12",
        "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
        "workers_dev": False,
        "preview_urls": False,
        "vars": {},
        "observability": {"enabled": True, "head_sampling_rate": 0.05},
    }
    module.NORMALIZED_DEFAULTS = {
        **module.NORMALIZED_DEFAULTS,
        "topLevelName": worker,
        "ratelimits": EXPECTED_RATELIMITS,
    }
    module.RECEIPT = "cms-renderer-native-artifact.json"
    module.PUBLIC_FILES = ()
    base_validate_output = module.validate_output

    def validate_output(directory, source=None):
        app = Path(directory).resolve()
        pointer = module.selected_redirect(app)
        redirect = module.read_json(pointer)
        if isinstance(redirect, dict) and isinstance(redirect.get("configPath"), str):
            dist = module.contained(app, app / "dist")
            config_path = module.emitted_path(dist, (app / module.REDIRECT).parent, redirect["configPath"])
            emitted = config_path.read_text() if config_path.is_file() else ""
            for name in FORBIDDEN_EMITTED_NAMES:
                module.require(name not in emitted, "provisioned binding named in emitted config: " + name)
        return base_validate_output(directory, source)

    module.validate_output = validate_output
    return module


def main():
    module = load_module()
    if "CMS_RENDERER_SOURCE_SHA" in os.environ:
        os.environ["APPS_SOURCE_SHA"] = os.environ["CMS_RENDERER_SOURCE_SHA"]
    else:
        os.environ.pop("APPS_SOURCE_SHA", None)
    module.main()


if __name__ == "__main__":
    main()
