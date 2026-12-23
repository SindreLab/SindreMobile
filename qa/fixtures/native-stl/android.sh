#!/usr/bin/env bash
# Only a newly created CI emulator; never address a connected phone.
set -euo pipefail
out="$1"
sdk="${ANDROID_HOME:?Android SDK required}"
adb="$sdk/platform-tools/adb"
img="system-images;android-36;google_apis;x86_64"
manager="$sdk/cmdline-tools/latest/bin"
serial=emulator-5580
if ! test -c /dev/kvm; then
  echo 'UNAVAILABLE: the hosted runner has no KVM; only the APK is verified.' | tee "$out/android-runtime.txt"
  exit 1
fi
if ! test -r /dev/kvm || ! test -w /dev/kvm; then
  echo 'UNAVAILABLE: the runner has no existing read/write KVM access; only the APK is verified. No permissions changed.' | tee "$out/android-runtime.txt"
  exit 1
fi
echo 'Using the runner’s existing KVM access; no permission changes.'
if ! test -x "$sdk/emulator/emulator" || ! test -d "$sdk/system-images/android-36/google_apis/x86_64"; then
  if ! timeout 8m "$manager/sdkmanager" --sdk_root="$sdk" emulator "$img" </dev/null >"$out/emulator-install.log" 2>&1; then
    echo 'UNAVAILABLE: the standard emulator image installation failed; see emulator-install.log.' | tee "$out/android-runtime.txt"
    exit 1
  fi
fi
# The runner must be disposable. Keep this AVD separate and never reuse a live emulator.
export ANDROID_AVD_HOME
ANDROID_AVD_HOME=$(mktemp -d "${RUNNER_TEMP:?disposable CI runner required}/sm-stl-avd.XXXXXXXX")
avd="${ANDROID_AVD_HOME##*/}"
if [[ $("$adb" -s "$serial" get-state 2>/dev/null || true) == device ]]; then
  echo 'UNAVAILABLE: the test emulator serial is already in use; refusing to use another device.' | tee "$out/android-runtime.txt"
  exit 1
fi
echo no | "$manager/avdmanager" create avd --name "$avd" --package "$img"
"$sdk/emulator/emulator" -avd "$avd" -port 5580 -no-window -no-audio -no-snapshot -no-boot-anim -gpu swiftshader >"$out/emulator.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
if ! timeout 120s "$adb" -s "$serial" wait-for-device; then
  echo 'UNAVAILABLE: emulator did not connect within 120s.' | tee "$out/android-runtime.txt"
  exit 1
fi
ready=
for _ in $(seq 1 100); do
  state=$("$adb" -s "$serial" shell getprop sys.boot_completed | tr -d '\r')
  if [ "$state" = 1 ]; then ready=1; break; fi
  sleep 2
done
if [ -z "$ready" ]; then
  echo 'UNAVAILABLE: emulator boot did not complete within 200s.' | tee "$out/android-runtime.txt"
  exit 1
fi
# Fail closed even if another process claimed the emulator port while this one was booting.
avd_name=$("$adb" -s "$serial" emu avd name | tr -d '\r' | head -n 1)
if ! kill -0 "$pid" 2>/dev/null || [[ "$avd_name" != "$avd" ]]; then
  echo 'UNAVAILABLE: the booted emulator is not the disposable AVD from this job.' | tee "$out/android-runtime.txt"
  exit 1
fi
device() { "$adb" -s "$serial" "$@"; }
device shell wm dismiss-keyguard
pkg=dev.sindremobile.stlqa
app_pid=
stage=install
finish() {
  local status=$?
  trap - EXIT
  if [ "$status" != 0 ]; then
    if ! test -s "$out/android-runtime.txt"; then
      printf 'FAIL: stage=%s; see app exit diagnostics and the original screenshot.\n' "$stage" >"$out/android-runtime.txt"
    fi
    # Only this app on the disposable runner. Do not read another process or a connected phone.
    device shell dumpsys activity exit-info "$pkg" >"$out/android-exit-info.txt" 2>&1 || true
    if [ -n "$app_pid" ]; then
      device logcat -d -b main -b crash --pid="$app_pid" -t 180 >"$out/android-app.log" 2>&1 || true
    fi
    cat "$out/android-runtime.txt"
  fi
  kill "$pid" 2>/dev/null || true
  exit "$status"
}
trap finish EXIT
device install "$out/app-preview.apk"
stage=launch
device shell am start -W -n "$pkg/.MainActivity"
app_pid=$(device shell pidof "$pkg" | tr -d '\r' | awk '{ print $1 }')
screenshot() { device exec-out screencap -p >"$out/$1.png"; }
get_ui() {
  device shell uiautomator dump /sdcard/sm-stl-qa.xml >/dev/null &&
    device exec-out cat /sdcard/sm-stl-qa.xml >"$out/android-ui-$stage.xml"
}
check() {
  local name="$1" mark="$2"
  stage="$name"
  for attempt in 1 2 3; do
    if get_ui && grep -Fq "package=\"$pkg\"" "$out/android-ui-$stage.xml" &&
      grep -Fq "$mark" "$out/android-ui-$stage.xml"; then
      screenshot "$name"
      return
    fi
    if ! device shell pidof "$pkg" >/dev/null; then break; fi
    sleep 2
  done
  screenshot "$name"
  printf 'FAIL: stage=%s; expected screen text %s. See original PNG and diagnostics.\n' "$stage" "$mark" >"$out/android-runtime.txt"
  return 1
}
tap() {
  local coord
  coord=$(python3 -c 'from xml.etree import ElementTree as E;import re,sys
root=E.parse(sys.argv[1])
for n in root.iter("node"):
 if sys.argv[2] in (n.attrib.get("text"),n.attrib.get("content-desc")):
  a,b,c,d=map(int,re.findall(r"\d+",n.attrib["bounds"]))
  if c>a and d>b:
   print(str((a+c)//2)+":"+str((b+d)//2));break
else:raise SystemExit("Missing button: "+sys.argv[2])' "$out/android-ui-$stage.xml" "$1")
  # The two integers were derived from this emulator's accessibility bounds.
  [[ "$coord" =~ ^[0-9]+:[0-9]+$ ]] || { echo "Invalid button coordinates: $1" >&2; return 1; }
  device shell input tap "${coord%%:*}" "${coord#*:}"
  sleep 2
}
sleep 7
check preflight '偏心衬套二维轮廓'
tap '测试原生 GL'
check gl-only '原生 GL 清屏已提交'
"$RUNNER_TEMP/sm-stl-pixels/bin/python" -c 'from PIL import Image;import sys
img=Image.open(sys.argv[1]).convert("RGB")
w,h=img.size
n=sum(abs(r-15)<=10 and abs(g-122)<=10 and abs(b-166)<=10 for r,g,b in img.getdata())
print("native GL context, clear-color pixels:",n)
assert n>=w*h*.035,"No native GL clear color visible"' "$out/gl-only.png"
tap '查看三维'
check initial '768 个三角面'
tap '向右旋转'
check rotated '768 个三角面'
tap '复位视角'
check reset '768 个三角面'
"$RUNNER_TEMP/sm-stl-pixels/bin/python" qa/fixtures/native-stl/pixels.py "$out" --android
tap '查看二维'
check fallback '偏心衬套二维轮廓'
echo 'PASS: x86_64 API 36 emulator rendered the outline, native GL clear and 768 triangle STL; rotate/reset via app buttons.' | tee "$out/android-runtime.txt"
