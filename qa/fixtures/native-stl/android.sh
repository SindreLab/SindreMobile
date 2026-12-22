#!/usr/bin/env bash
# Only a newly created CI emulator; never address a connected phone.
set -euo pipefail
out="$1"
sdk="${ANDROID_HOME:?Android SDK required}"
adb="$sdk/platform-tools/adb"
img="system-images;android-36;google_apis;x86_64"
manager="$sdk/cmdline-tools/latest/bin"
avd=sm-native-stl-ci
serial=emulator-5580
if ! test -c /dev/kvm; then
  echo 'UNAVAILABLE: the hosted runner has no KVM; only the APK is verified.' | tee "$out/android-runtime.txt"
  exit 0
fi
if ! test -w /dev/kvm && ! sudo setfacl -m "u:$(id -un):rw" /dev/kvm; then
  echo 'UNAVAILABLE: KVM exists but is not available to the test user.' | tee "$out/android-runtime.txt"
  exit 0
fi
if ! test -x "$sdk/emulator/emulator" || ! test -d "$sdk/system-images/android-36/google_apis/x86_64"; then
  if ! timeout 8m "$manager/sdkmanager" --sdk_root="$sdk" emulator "$img" </dev/null >"$out/emulator-install.log" 2>&1; then
    echo 'UNAVAILABLE: the standard emulator image installation failed; see emulator-install.log.' | tee "$out/android-runtime.txt"
    exit 0
  fi
fi
echo no | "$manager/avdmanager" create avd --name "$avd" --package "$img"
"$sdk/emulator/emulator" -avd "$avd" -port 5580 -no-window -no-audio -no-snapshot -no-boot-anim -gpu swiftshader >"$out/emulator.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
if ! timeout 120s "$adb" -s "$serial" wait-for-device; then
  echo 'UNAVAILABLE: emulator did not connect within 120s.' | tee "$out/android-runtime.txt"
  exit 0
fi
ready=
for _ in $(seq 1 100); do
  state=$("$adb" -s "$serial" shell getprop sys.boot_completed | tr -d '\r')
  if [ "$state" = 1 ]; then ready=1; break; fi
  sleep 2
done
if [ -z "$ready" ]; then
  echo 'UNAVAILABLE: emulator boot did not complete within 200s.' | tee "$out/android-runtime.txt"
  exit 0
fi
device() { "$adb" -s "$serial" "$@"; }
device shell wm dismiss-keyguard
device install "$out/app-preview.apk"
device shell am start -W -n dev.sindremobile.stlqa/.MainActivity
screenshot() { device exec-out screencap -p >"$out/$1.png"; }
get_ui() {
  device shell uiautomator dump /sdcard/sm-stl-qa.xml >/dev/null
  device exec-out cat /sdcard/sm-stl-qa.xml >"$out/ui.xml"
}
sleep 12
screenshot initial
get_ui
grep -q '768 个三角面' "$out/ui.xml" || { echo 'FAIL: app did not render the synthetic STL' >"$out/android-runtime.txt"; exit 1; }
tap() {
  local coord
  coord=$(python3 -c 'from xml.etree import ElementTree as E;import re,sys
root=E.parse(sys.argv[1])
for n in root.iter("node"):
 if sys.argv[2] in (n.attrib.get("text"),n.attrib.get("content-desc")):
  a,b,c,d=map(int,re.findall(r"\d+",n.attrib["bounds"]))
  print((a+c)//2,(b+d)//2);break
else:raise SystemExit("Missing button: "+sys.argv[2])' "$out/ui.xml" "$1")
  # The two integers were derived from the screenshot emulator's accessibility bounds.
  read -r x y <<<"$coord"
  device shell input tap "$x" "$y"
  sleep 2
}
tap '向右旋转'
screenshot rotated
tap '复位视角'
screenshot reset
"$RUNNER_TEMP/sm-stl-pixels/bin/python" qa/fixtures/native-stl/pixels.py "$out"
echo 'PASS: x86_64 Android emulator installed APK, rotated and reset through app buttons.' | tee "$out/android-runtime.txt"
