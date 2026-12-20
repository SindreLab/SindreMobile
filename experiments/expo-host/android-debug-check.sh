#!/usr/bin/env bash
# Only inspects existing inputs or APK. It never downloads, signs, installs or uploads anything.
set -euo pipefail
case "${1:-}" in
  host)
    : "${ANDROID_HOME:?No preinstalled Android SDK}" "${JAVA_HOME_17_X64:?No preinstalled Temurin JDK 17}"
    test -x "$JAVA_HOME_17_X64/bin/javac"
    test -r "$ANDROID_HOME/platforms/android-37.0/android.jar" || test -r "$ANDROID_HOME/platforms/android-37/android.jar"
    test -x "$ANDROID_HOME/build-tools/37.0.0/aapt"
    test -x "$ANDROID_HOME/build-tools/37.0.0/apksigner"
    test -x "$ANDROID_HOME/cmake/3.22.1/bin/cmake"
    test -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
    test -s "$ANDROID_HOME/licenses/android-sdk-license"
    node -e 'let [major,minor]=process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 18)) process.exit(1)'
    git --version; node --version; "$JAVA_HOME_17_X64/bin/javac" -version
    for dir in "$PWD" "$ANDROID_HOME" "${RUNNER_TEMP:-/tmp}"; do
      free_kib=$(df -Pk "$dir" | awk 'END{print $4}')
      printf 'Free disk before download (KiB): %s\n' "$free_kib"
      if (( free_kib < 12 * 1024 * 1024 )); then echo 'Need 12 GiB free; no download attempted.' >&2; exit 1; fi
    done
    ;;
  ndk)
    : "${ANDROID_HOME:?No SDK}"; rev=27.1.12297006
    grep -Eq '^Pkg\.Revision[[:space:]]*=[[:space:]]*27\.1\.12297006[[:space:]]*$' "$ANDROID_HOME/ndk/$rev/source.properties"
    test -x "$ANDROID_HOME/ndk/$rev/toolchains/llvm/prebuilt/linux-x86_64/bin/clang"
    printf 'Pinned Linux NDK: %s\n' "$rev"
    du -hs "$ANDROID_HOME/ndk/$rev"
    ;;
  project)
    test -f android/app/src/main/AndroidManifest.xml
    grep -Fq gradle-9.4.1-bin.zip android/gradle/wrapper/gradle-wrapper.properties
    grep -Fq 'dev.sindremobile.probe' android/app/build.gradle
    ;;
  apk)
    : "${ANDROID_HOME:?No SDK}"; tools="$ANDROID_HOME/build-tools/37.0.0"
    apk=android/app/build/outputs/apk/debug/app-debug.apk
    test -s "$apk"
    "$tools/apksigner" verify --verbose "$apk"
    info=$("$tools/aapt" dump badging "$apk")
    grep -Fq "package: name='dev.sindremobile.probe'" <<<"$info"
    grep -Fq 'application-debuggable' <<<"$info"
    python3 - "$apk" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    names = archive.namelist()
    assert archive.testzip() is None, "APK ZIP checksum failure"
    assert "AndroidManifest.xml" in names and "classes.dex" in names, "manifest/dex missing"
    libs = [name for name in names if name.startswith("lib/") and name.endswith(".so")]
    assert libs and {name.split("/")[1] for name in libs} == {"arm64-v8a"}, "unexpected or missing ABI"
    print("debug APK, arm64-v8a native libraries:", len(libs))
PY
    wc -c <"$apk"; sha256sum "$apk"
    ;;
  *) echo 'Usage: bash android-debug-check.sh host|ndk|project|apk' >&2; exit 2 ;;
esac
