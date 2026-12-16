"""Validate and preserve the Parley native artifact; never deploy.

Reuses the reviewed Apps seal/restore implementation with Parley's Worker
identity, bindings, public files and source-SHA channel.
"""
import importlib.util
import os
from pathlib import Path


def profile_name():
    profile = os.environ.get("VITE_PARLEY_NATIVE_PROFILE", "staging")
    if profile not in ("staging", "production"):
        raise ValueError("Invalid Parley deployment profile")
    return profile


def worker_name():
    return (
        "tuturuuu-parley"
        if profile_name() == "production"
        else "tuturuuu-parley-vite-staging"
    )


def load():
    profile = profile_name()
    production = profile == "production"
    worker = worker_name()
    path = Path(__file__).with_name("apps-native-artifact.py")
    spec = importlib.util.spec_from_file_location("parley_native_artifact_base", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    vars_expected = {
        "TUTURUUU_NOINDEX": "1",
        "NEXT_PUBLIC_MEETING_APP": "parley",
        "NEXT_PUBLIC_APP_URL": (
            "https://parley.tuturuuu.com"
            if production
            else "https://parley.tutur3u.com"
        ),
        "NEXT_PUBLIC_WEB_APP_URL": (
            "https://tuturuuu.com" if production else "https://web.tutur3u.com"
        ),
        "MEET_REALTIME_URL": "wss://meet-realtime.tuturuuu.com/realtime",
        "MEET_CLASS_ATTENDANCE_ENABLED": "false",
        "MEET_CLASS_TIMER_ENABLED": "true",
    }

    identity = {
        **module.IDENTITY,
        "name": worker,
        "compatibility_date": "2026-10-12",
        "compatibility_flags": [
            "nodejs_compat",
            "global_fetch_strictly_public",
            "enable_request_signal",
        ],
        "workers_dev": False,
        "vars": vars_expected,
    }
    defaults = {
        **module.NORMALIZED_DEFAULTS,
        "topLevelName": worker,
        "upload_source_maps": False,
    }
    if production:
        identity["account_id"] = "e8912e2867beecc673d171907bf09649"
        identity["placement"] = {"region": "aws:ap-southeast-1"}
        identity["secrets"] = {
            "required": [
                "MEET_REALTIME_TOKEN_SECRET",
                "NEXT_PUBLIC_SUPABASE_URL",
                "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
                "SUPABASE_SECRET_KEY",
            ]
        }
        defaults["durable_objects"] = {
            "bindings": [
                {
                    "name": "MEET_LIVE",
                    "class_name": "MeetLiveDurableObject",
                    "script_name": "tuturuuu-meet",
                }
            ]
        }
        defaults["services"] = [
            {
                "binding": "MEETING_AI_PROVIDER",
                "service": "tuturuuu-meet",
                "entrypoint": "MeetingAIProvider",
            }
        ]

    module.IDENTITY = identity
    module.NORMALIZED_DEFAULTS = defaults
    module.RECEIPT = "parley-native-artifact.json"
    module.PUBLIC_FILES = (
        "robots.txt",
        "meet-live-processor.js",
        "meet-audio-processor.js",
    )
    return module


def main():
    if "PARLEY_SOURCE_SHA" in os.environ:
        os.environ["APPS_SOURCE_SHA"] = os.environ["PARLEY_SOURCE_SHA"]
    else:
        os.environ.pop("APPS_SOURCE_SHA", None)
    load().main()


if __name__ == "__main__":
    main()
