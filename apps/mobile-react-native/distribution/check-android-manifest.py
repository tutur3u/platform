"""Verify the bundle modules, permissions and backup rules of the built app."""

import sys
from xml.etree import ElementTree
from zipfile import ZipFile

ANDROID = "{http://schemas.android.com/apk/res/android}"
ANDROID_NAME = f"{ANDROID}name"
ALLOWED = {
    "android.permission.INTERNET",
    "android.permission.ACCESS_NETWORK_STATE",
}


def check(bundle, manifest, app_id):
    allowed = ALLOWED | {f"{app_id}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"}
    with ZipFile(bundle) as archive:
        manifests = [
            name for name in archive.namelist()
            if name.endswith("/manifest/AndroidManifest.xml")
        ]
    if manifests != ["base/manifest/AndroidManifest.xml"]:
        raise ValueError("Expected exactly one Android module (base)")

    root = ElementTree.parse(manifest).getroot()
    if root.tag != "manifest":
        raise ValueError("Missing Android manifest")
    permissions = {
        node.attrib[ANDROID_NAME]
        for node in root
        if node.tag.startswith("uses-permission")
    }
    if "android.permission.INTERNET" not in permissions or permissions - allowed:
        raise ValueError(f"Unexpected permissions: {sorted(permissions)}")

    # A dependency's own rules would let Android copy stored values to another
    # phone. plugins/with-no-backup.js excludes everything.
    application = root.find("application")
    expected = {
        "allowBackup": "false",
        "fullBackupContent": "@xml/app_backup_rules",
        "dataExtractionRules": "@xml/app_data_extraction_rules",
    }
    if application is None or any(
        application.get(f"{ANDROID}{name}") != value
        for name, value in expected.items()
    ):
        raise ValueError("Unexpected backup rules")


if __name__ == "__main__":
    check(*sys.argv[1:])
