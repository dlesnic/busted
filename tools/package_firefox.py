#!/usr/bin/env python3
"""Build the Firefox package: the extension/ folder with a Firefox manifest.

The code is the same as in the Chrome package. Only manifest.json differs:
  - the background script is listed as an event page (Firefox has no extension service workers)
  - "favicon" is left out (Chrome only) and "webNavigation" is added (see service-worker.js)
  - the add-on ID and the "collects no data" statement that Mozilla asks for
Output: dist/firefox/ (to load or test) and dist/busted-firefox-<version>.zip (to upload).
"""
import json, pathlib, shutil, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / "extension", ROOT / "dist" / "firefox"
ADDON_ID = "busted@gotbusted.app"
MIN_FIREFOX = "140.0"  # the first version that understands data_collection_permissions


def firefox_manifest(m):
    m = dict(m)
    m["background"] = {"scripts": [m["background"]["service_worker"]], "type": "module"}
    m["permissions"] = [p for p in m["permissions"] if p != "favicon"] + ["webNavigation"]
    m["browser_specific_settings"] = {"gecko": {
        "id": ADDON_ID,
        "strict_min_version": MIN_FIREFOX,
        "data_collection_permissions": {"required": ["none"]},
    }}
    # No "gecko_android" key on purpose: it would declare Busted compatible with Firefox for Android, where it
    # is not tested. The linter's warning about Android and data_collection_permissions is the price.
    return m


def build(out=OUT):
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(SRC, out, ignore=shutil.ignore_patterns(".DS_Store"))
    manifest = firefox_manifest(json.loads((SRC / "manifest.json").read_text()))
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    # The few texts that name the browser ("...removed from Chrome") name Firefox here.
    for f in sorted((out / "_locales").glob("*/messages.json")):
        text = f.read_text(encoding="utf-8")
        if "Chrome" in text:
            f.write_text(text.replace("Chrome", "Firefox"), encoding="utf-8")
    return manifest


if __name__ == "__main__":
    version = build()["version"]
    target = ROOT / "dist" / f"busted-firefox-{version}.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(OUT.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(OUT).as_posix())
    print(f"dist/firefox/  and  dist/{target.name}  ({target.stat().st_size} bytes)")
