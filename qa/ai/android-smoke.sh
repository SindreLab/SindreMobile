#!/usr/bin/env bash
set -euo pipefail
apk=$(node -p '"dist/android/"+require("./dist/compatibility.json").android.artifact')
id=$(node -p 'require("./dist/compatibility.json").android.appId')
adb install -r "$apk"
# CI 独立模拟器：清除上轮测试日志，避免回读旧的完成标记。
adb shell am force-stop "$id"
adb logcat -c
adb logcat -b crash -c
adb shell am start -W -n "$id/.MainActivity"
get_app_pid() { adb shell pidof -s "$id" 2>/dev/null | tr -d '\r' || true; }
observed_pid=$(get_app_pid)
# Only public third-party R8 declarations, read from the exact Gradle-resolved AAR/JAR files.
# Never dump an application's other configuration or Gradle credentials.
r8_evidence() {
  config=dist/android/qa-r8-configuration.txt
  if [[ -f "$config" ]]; then
    echo 'Merged release R8 rules (official SDK classes):'
    grep -Ei -A 2 'com\.google\.(mediapipe|protobuf|common\.flogger)|androidx\.(room|work)' "$config" | head -200 || true
  else echo 'Merged R8 configuration unavailable'; fi
  python3 - <<'PY' || true
from pathlib import Path
import os
from zipfile import ZipFile
from io import BytesIO
root = Path(os.environ.get('GRADLE_USER_HOME', Path.home() / '.gradle')) / 'caches/modules-2/files-2.1'
groups = ['com.google.mediapipe','com.google.protobuf','com.google.flogger','androidx.room','androidx.work']
def rules(z):
    for name in z.namelist():
        leaf = name.lower()
        if leaf.endswith(('proguard.txt','proguard-rules.pro','consumer-rules.pro')) or ('meta-inf/' in leaf and 'proguard' in leaf and leaf.endswith(('.pro','.txt','.pgcfg'))):
            print('RULES:', name)
            print(z.read(name).decode('utf-8','replace')[:6000])
for group in groups:
    for path in sorted((root / group).glob('*/*/*/*')):
        if path.suffix not in ('.aar','.jar') or path.name.endswith(('-sources.jar','-javadoc.jar')):
            continue
        print('PUBLIC SDK ARTIFACT:', '/'.join(path.relative_to(root).parts[:3]), path.name)
        with ZipFile(path) as z:
            rules(z)
            if 'classes.jar' in z.namelist():
                with ZipFile(BytesIO(z.read('classes.jar'))) as j:
                    rules(j)
PY
}
diagnostics() {
  pid=$(get_app_pid)
  # The failing process may already be dead; retain the exact fresh-launch PID for logcat.
  if [[ "$observed_pid" =~ ^[0-9]+$ ]]; then pid="$observed_pid"; fi
  echo "Native AI test app PID: $pid"
  # Capture this synthetic test process's SDK/JNI diagnostics, not arbitrary emulator apps.
  if [[ "$pid" =~ ^[0-9]+$ ]]; then adb logcat -d --pid="$pid" -t 250 || true; fi
  echo 'Native AI test app JS/runtime diagnostics:'
  trace=$(mktemp)
  adb logcat -d -s SindreAIQANative:V ReactNativeJS:V AndroidRuntime:E > "$trace" || true
  tail -260 "$trace"
  mapping=dist/android/qa-r8-mapping.txt
  jar=$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/com.android.tools/r8" -name 'r8-*.jar' -print -quit 2>/dev/null || true)
  if [[ -f "$mapping" && -n "$jar" ]]; then
    echo 'Retraced native SDK exceptions:'
    sed -E 's/^.* (SindreAIQANative|AndroidRuntime): //' "$trace" |
      java -cp "$jar" com.android.tools.r8.retrace.Retrace "$mapping" | tail -180 || true
  else echo 'R8 Retrace or mapping unavailable'; fi
  rm -f "$trace"
  adb logcat -b crash -d -t 80 || true
  r8_evidence
}
for i in $(seq 1 55); do
  current_pid=$(get_app_pid)
  if [[ "$observed_pid" =~ ^[0-9]+$ && "$current_pid" != "$observed_pid" ]]; then
    # Do not mistake an ADB transport interruption for an app crash. Confirm on the live device.
    if [[ "$(adb get-state 2>/dev/null || true)" == device && "$(get_app_pid)" != "$observed_pid" ]]; then
      echo "Native AI test app process $observed_pid stopped or changed before verification"
      diagnostics
      exit 1
    fi
  elif [[ "$current_pid" =~ ^[0-9]+$ ]]; then
    observed_pid="$current_pid"
  elif [[ "$(adb get-state 2>/dev/null || true)" == device ]]; then
    # A very early crash may prevent obtaining any PID. Only match this app in the fresh crash log.
    crash=$(adb logcat -b crash -d -t 100 2>/dev/null || true)
    if grep -Fq "Process: $id," <<< "$crash" || grep -Fq ">>> $id <<<" <<< "$crash" || grep -Fq "Cmdline: $id" <<< "$crash"; then
      echo 'Native AI test app crashed before a PID could be observed'
      diagnostics
      exit 1
    fi
  fi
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
