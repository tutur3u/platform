"""Verify the preview's bundle modules and the permissions in its merged manifest."""

import sys
from xml.etree import ElementTree
from zipfile import ZipFile

ANDROID_NAME = "{http://schemas.android.com/apk/res/android}name"
ALLOWED = {
    "android.permission.INTERNET",
    "android.permission.ACCESS_NETWORK_STATE",
    "com.tuturuuu.app.mobile.dev.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
}


def check(bundle, manifest):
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
    if "android.permission.INTERNET" not in permissions or permissions - ALLOWED:
        raise ValueError(f"Unexpected preview permissions: {sorted(permissions)}")


if __name__ == "__main__":
    check(*sys.argv[1:])
