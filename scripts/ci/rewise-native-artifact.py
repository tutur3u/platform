"""Validate and preserve the rewise staging artifact; never deploy.

Reuses the reviewed Apps seal/restore implementation with this app's Worker
identity, public files and source-SHA channel.
"""
import importlib.util
import os
from pathlib import Path

PROFILE = os.environ.get("VITE_REWISE_NATIVE_PROFILE") or "staging"
if PROFILE not in ("staging", "production"):
    raise ValueError("unknown VITE_REWISE_NATIVE_PROFILE: " + PROFILE)
WORKER = "tuturuuu-rewise" if PROFILE == "production" else "tuturuuu-rewise-vite-staging"
PUBLIC_FILES = (
    "robots.txt",
)


def load():
    path = Path(__file__).with_name("apps-native-artifact.py")
    spec = importlib.util.spec_from_file_location("rewise_native_artifact_base", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.IDENTITY = {
        **module.IDENTITY,
        "name": WORKER,
        "preview_urls": False,
        "vars": {
            "TUTURUUU_NOINDEX": "0" if PROFILE == "production" else "1",
            "TUTURUUU_SERVICE_NAME": WORKER,
            # Mirrors apps/rewise/void.config.ts: only the exact string "true" enables it.
            "AI_BYOK_ENABLED": "true" if os.environ.get("AI_BYOK_ENABLED") == "true" else "false",
            **({"ABUSE_GUARD_FAMILIES": "proxy"} if PROFILE == "production" else {}),
        },
        "compatibility_date": "2026-10-12",
        "compatibility_flags": ["nodejs_compat","global_fetch_strictly_public"],
        "workers_dev": False,
    }
    # Exact service binding from apps/rewise/void.config.ts. Any other list fails.
    module.NORMALIZED_DEFAULTS = {
        **module.NORMALIZED_DEFAULTS,
        "topLevelName": WORKER,
        "services": [
            {
                "binding": "ABUSE_GUARD",
                "service": "tuturuuu-abuse-guard",
                "entrypoint": "AbuseGuardEntrypoint",
            },
        ],
    }
    module.RECEIPT = "rewise-native-artifact.json"
    module.PUBLIC_FILES = PUBLIC_FILES
    return module


def main():
    # The shared CLI reads its exact source from APPS_SOURCE_SHA.
    if "REWISE_SOURCE_SHA" in os.environ:
        os.environ["APPS_SOURCE_SHA"] = os.environ["REWISE_SOURCE_SHA"]
    else:
        os.environ.pop("APPS_SOURCE_SHA", None)
    load().main()


if __name__ == "__main__":
    main()
