"""Verify the final, signed Play AAB itself (not just the Debug APK)."""
from __future__ import annotations

import hashlib
import json
import re
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

EXPECTED_CERT = "8D:60:C6:C4:74:74:6D:35:BC:32:5E:F4:2B:DA:2E:2D:0D:21:F6:60:08:C3:57:14:EA:C3:54:F2:7B:45:F1:2F"


def varint(data, pos):
    value = shift = 0
    while True:
        byte = data[pos]
        pos += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, pos
        shift += 7
        if shift > 63:
            raise ValueError("Invalid protobuf varint")


def fields(data):
    pos = 0
    while pos < len(data):
        tag, pos = varint(data, pos)
        number, wire = tag >> 3, tag & 7
        if wire == 0:
            value, pos = varint(data, pos)
        elif wire == 2:
            length, pos = varint(data, pos)
            value = data[pos:pos + length]
            pos += length
        elif wire in (1, 5):
            size = 8 if wire == 1 else 4
            value = data[pos:pos + size]
            pos += size
        else:
            raise ValueError(f"Unsupported protobuf wire type: {wire}")
        yield number, value


def first(data, field, default=b""):
    return next((value for number, value in fields(data) if number == field), default)


def attributes(element):
    result = {}
    for number, data in fields(element):
        if number == 4:
            result[first(data, 2).decode()] = first(data, 3).decode()
    return result


def child_elements(element):
    for number, node in fields(element):
        if number == 5:
            child = first(node, 1)
            if child:
                yield child


def manifest_summary(archive):
    root = first(archive.read("base/manifest/AndroidManifest.xml"), 1)
    assert first(root, 3) == b"manifest"
    info = attributes(root)
    for child in child_elements(root):
        tag = first(child, 3)
        if tag == b"uses-sdk":
            info.update(attributes(child))
    info["permissions"] = sorted(
        attributes(child).get("name", "")
        for child in child_elements(root)
        if first(child, 3).startswith(b"uses-permission")
    )
    return info


def arm64_alignment(data):
    assert data[:6] == b"\x7fELF\x02\x01", "Expected little-endian 64-bit ELF"
    assert struct.unpack_from("<H", data, 18)[0] == 183, "Expected ARM64 library"
    offset = struct.unpack_from("<Q", data, 32)[0]
    size, count = struct.unpack_from("<HH", data, 54)
    alignments = [
        struct.unpack_from("<Q", data, offset + i * size + 48)[0]
        for i in range(count)
        if struct.unpack_from("<I", data, offset + i * size)[0] == 1
    ]
    assert alignments and min(alignments) >= 16384, "ARM64 ELF LOAD alignment below 16 KiB"
    return alignments


def verify_web_assets(archive, prefix):
    names = [name[len(prefix):] for name in archive.namelist() if name.startswith(prefix)]
    assert "index.html" in names and "startup-motion-v2.js" in names, "Missing current app shell"
    prohibited = [name for name in names if re.search(
        r"^assets/(?:Subscription-|SubscriptionWalletCheckout-|WalletPilot-|WalletTopupSuccess-|Store-|OperationsAdmin-|BankRefundForm-|PaymentHistory-|AppearanceThemesSection-|adminControl-)", name
    ) or re.match(r"^(?:about|en|dentistry|medicine|features|help|home|public-site)/", name)
       or name.startswith("card/") and not name.endswith(".woff2") and not name.endswith("/")
       or name in {"robots.txt", "sitemap.xml", "llms.txt", "public-search-routes.json"}]
    assert not prohibited, f"Financial or website assets present: {prohibited}"
    forbidden = (
        b"/payments/manual-libyana", b"/payments/lockin-codes/redeem",
        b"/payments/intents", b"/wallet-pilot/operation",
        b"/subscriptions/current/cancel", b"/store/themes/",
        b"Lock Coin through eligible study activities", b"https://lockin.ly/pricing",
    )
    for name in names:
        if name.endswith((".js", ".html", ".json")) and not name.startswith("policies/"):
            data = archive.read(prefix + name)
            for marker in forbidden:
                assert marker not in data, f"Financial implementation/copy: {name}: {marker!r}"
    for name in names:
        if re.match(r"^assets/(?:en|ar)-.+\.js$", name):
            data = archive.read(prefix + name)
            assert not re.search(rb'"(?:wallet|store|payments|refunds)\.[^"]+"\s*:', data), name


def verify(path, code, *, require_financial_exclusion=True):
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
        info = manifest_summary(archive)
        assert info["package"] == "ly.lockin.app", info
        assert info["versionCode"] == str(code), info
        assert info["targetSdkVersion"] == "36" and info["minSdkVersion"] == "26", info
        assert not any("SMS" in permission for permission in info["permissions"]), info
        config = json.loads(archive.read("base/assets/capacitor.config.json"))
        assert config["appId"] == "ly.lockin.app"
        assert config["server"]["hostname"] == "staging-app.lockin.ly"
        assert not config["android"]["webContentsDebuggingEnabled"]
        libs = [name for name in archive.namelist() if name.startswith("base/lib/arm64-v8a/") and name.endswith(".so")]
        assert libs, "ARM64 library missing"
        for name in libs:
            arm64_alignment(archive.read(name))
        if require_financial_exclusion:
            verify_web_assets(archive, "base/assets/public/")
    output = subprocess.check_output(["keytool", "-printcert", "-jarfile", str(path)], text=True)
    assert EXPECTED_CERT in output, "AAB certificate differs from rejected signed release"
    subprocess.run(["jarsigner", "-verify", str(path)], check=True, stdout=subprocess.DEVNULL)
    print(json.dumps({"manifest": info, "certificate_sha256": EXPECTED_CERT,
                      "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}, indent=2))


if __name__ == "__main__":
    verify(Path(sys.argv[1]), int(sys.argv[2]))
