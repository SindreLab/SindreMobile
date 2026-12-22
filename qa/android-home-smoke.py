"""Android Project Notes smoke; only the CI-owned emulator may be touched."""
import json
import os
import re
import struct
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = "dev.sindremobile.fieldnotes"
SAMPLE = "QA-204"
FALLBACK = "此平台暂不支持扫码，可手动输入编号。"

def elements(xml):
    return [node for node in ET.fromstring(xml).iter("node") if node.get("package") == PACKAGE]

def named(nodes, text):
    return next((n for n in nodes if text in (n.get("text"), n.get("content-desc"))), None)

def center(node):
    match = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    if not match:
        raise ValueError("No valid touch bounds")
    l, t, r, b = map(int, match.groups())
    if r <= l or b <= t:
        raise ValueError("Empty touch target")
    return str((l + r) // 2), str((t + b) // 2)

def main():
    serial, folder = sys.argv[1:]
    if serial != "emulator-5554":
        raise RuntimeError("Refusing any target except the isolated CI emulator")
    adb_path = os.environ["SM_QA_ADB"]
    def adb(*args, binary=False, limit=15):
        return subprocess.check_output([adb_path, "-s", serial, *args], timeout=limit,
                                       text=not binary, stderr=subprocess.PIPE)
    assert adb("shell", "getprop", "ro.kernel.qemu").strip() == "1"
    assert adb("shell", "getprop", "ro.product.cpu.abi").strip() == "x86_64"

    def wait_for(predicate):
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            try:
                adb("shell", "uiautomator", "dump", "/sdcard/sm-home.xml", limit=8)
                found = predicate(elements(adb("exec-out", "cat", "/sdcard/sm-home.xml", limit=8)))
                if found is not None:
                    return found
            except (subprocess.SubprocessError, ET.ParseError):
                pass
            time.sleep(.6)
        raise RuntimeError("Expected state did not appear in Project Notes")
    assert "Status: ok" in adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
    wait_for(lambda nodes: named(nodes, "项目手记"))
    field = wait_for(lambda nodes: next((n for n in nodes if n.get("class", "").endswith("EditText")), None))
    adb("shell", "input", "tap", *center(field))
    adb("shell", "input", "text", SAMPLE)
    wait_for(lambda nodes: named(nodes, SAMPLE))
    action = wait_for(lambda nodes: named(nodes, "扫码填入"))
    adb("shell", "input", "tap", *center(action))
    wait_for(lambda nodes: named(nodes, FALLBACK) if named(nodes, SAMPLE) is not None else None)
    assert re.fullmatch(r"\d+( \d+)*", adb("shell", "pidof", PACKAGE).strip())
    proof = Path(folder)
    proof.mkdir(exist_ok=True)
    screen = adb("exec-out", "screencap", "-p", binary=True)
    assert screen.startswith(b"\x89PNG\r\n\x1a\n") and len(screen) > 1024
    (proof / "home.png").write_bytes(screen)
    report = dict(target="Android Emulator (not physical)", api=adb("shell", "getprop", "ro.build.version.sdk").strip(),
                  abi="x86_64", installed=True, foreground=True, textRetained=True,
                  scanFallback=True, scanFallbackNoticeVisible=True, screen=struct.unpack(">II", screen[16:24]))
    (proof / "result.json").write_text(json.dumps(report, ensure_ascii=False) + "\n", encoding="utf-8")
    print("ANDROID_HOME_SMOKE_PASS", json.dumps(report, ensure_ascii=False))

if __name__ == "__main__":
    main()

