#!/usr/bin/env bash
set -euo pipefail
apk=$(node -p '"dist/android/"+require("./dist/compatibility.json").android.artifact')
id=$(node -p 'require("./dist/compatibility.json").android.appId')
adb install -r "$apk"
adb shell am start -W -n "$id/.MainActivity"
for i in $(seq 1 55); do
  if adb shell uiautomator dump /sdcard/sindre-ai-smoke.xml >/dev/null 2>&1; then
    xml=$(adb shell cat /sdcard/sindre-ai-smoke.xml)
    if grep -q 'AI VERIFIED' <<< "$xml"; then echo 'Android emulator: two distinct fixtures, repeat, invalid image, cleanup verified'; exit 0; fi
    if grep -q 'AI FAILED:' <<< "$xml"; then echo "$xml"; exit 1; fi
  fi
  sleep 2
done
echo 'No native JS success marker received'; exit 1
