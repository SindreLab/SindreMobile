#!/usr/bin/env bash
set -euo pipefail
apk=$(node -p '"dist/android/"+require("./dist/compatibility.json").android.artifact')
id=$(node -p 'require("./dist/compatibility.json").android.appId')
adb install -r "$apk"
# CI 独立模拟器：清除上轮测试日志，避免回读旧的完成标记。
adb shell am force-stop "$id"
adb logcat -c
adb shell am start -W -n "$id/.MainActivity"
diagnostics() {
  pid=$(adb shell pidof -s "$id" 2>/dev/null | tr -d '\r' || true)
  echo "Native AI test app PID: $pid"
  # Capture this synthetic test process's SDK/JNI diagnostics, not arbitrary emulator apps.
  if [[ "$pid" =~ ^[0-9]+$ ]]; then adb logcat -d --pid="$pid" -t 250 || true; fi
  echo 'Native AI test app JS/runtime diagnostics:'
  adb logcat -d -s ReactNativeJS:V AndroidRuntime:E | tail -180 || true
  adb logcat -b crash -d -t 80 || true
}
for i in $(seq 1 55); do
  if adb shell uiautomator dump /sdcard/sindre-ai-smoke.xml >/dev/null 2>&1; then
    xml=$(adb shell cat /sdcard/sindre-ai-smoke.xml)
    if grep -q 'AI VERIFIED' <<< "$xml"; then echo 'Android emulator: two distinct fixtures, repeat, invalid image, cleanup verified'; exit 0; fi
    if grep -q 'AI FAILED:' <<< "$xml"; then echo "$xml"; diagnostics; exit 1; fi
  fi
  # 仅接受本次 QA verify() 整体完成的唯一标记；屏幕取不到时也能真实验收。
  log=$(adb logcat -d -s ReactNativeJS:I | grep -F '[SINDRE_NATIVE_AI_SMOKE] ' || true)
  if grep -Fq '[SINDRE_NATIVE_AI_SMOKE] AI FAILED:' <<< "$log"; then echo "$log"; diagnostics; exit 1; fi
  if grep -Fq '[SINDRE_NATIVE_AI_SMOKE] AI VERIFIED' <<< "$log"; then
    echo "$log"
    echo 'Android emulator: synthetic native AI inference and cleanup verified via JS marker'
    exit 0
  fi
  sleep 2
done
echo 'No native JS success marker received'
diagnostics
exit 1
