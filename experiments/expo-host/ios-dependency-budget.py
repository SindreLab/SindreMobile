"""Use the default public origin and the same HEAD/redirect method as RN CocoaPods, without logging in."""
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlparse

RN, HERMES = "0.88.2", "260318099.0.5"
ORIGIN = "https://repo.reactnative.dev/maven2"
ALLOWED = {"repo.reactnative.dev", "repo1.maven.org", "repo.maven.apache.org"}
PATHS = [
    f"com/facebook/react/react-native-artifacts/{RN}/react-native-artifacts-{RN}-reactnative-{kind}-{mode}.tar.gz"
    for kind in ("core", "dependencies") for mode in ("debug", "release")
] + [f"com/facebook/hermes/hermes-ios/{HERMES}/hermes-ios-{HERMES}-hermes-ios-{mode}.tar.gz"
     for mode in ("debug", "release")]
EXPECTED = [100978789, 32044469, 39463291, 32024545, 31849331, 25383472]


def final_content_length(headers):
    last = re.split(r"(?m)^HTTP/\S+[ \t]+\d{3}[^\r\n]*", headers)[-1]
    sizes = re.findall(r"(?im)^Content-Length:[ \t]*([0-9]+)[ \t]*\r?$", last)
    return int(sizes[0]) if len(sizes) == 1 else None


def size(path):
    # The release Pods themselves use curl -I -L. Additional flags cap time and redirects, require
    # HTTPS and log only public endpoint status/host/length. No auth, alternate endpoint or archive GET.
    with tempfile.TemporaryDirectory(prefix="sm-head-") as directory:
        headers = Path(directory, "headers")
        result = subprocess.run([
            "curl", "-o", "/dev/null", "--silent", "--show-error", "-I", "-L",
            "--proto", "=https", "--proto-redir", "=https", "--max-redirs", "3",
            "--connect-timeout", "5", "--max-time", "14", "-D", str(headers),
            "-w", "%{http_code}\t%{url_effective}", f"{ORIGIN}/{path}",
        ], capture_output=True, text=True)
        fields = result.stdout.split("\t", 1)
        code = fields[0] if fields else "000"
        host = urlparse(fields[1]).hostname if len(fields) == 2 else None
        print(f"{path.rsplit('/',1)[-1]}: HTTP {code}, host={host}, curl={result.returncode}", flush=True)
        if result.returncode or code != "200" or host not in ALLOWED:
            raise SystemExit("Upstream public HEAD did not confirm artifact; stop before installation.")
        count = final_content_length(headers.read_text(encoding="iso-8859-1"))
        if count is None:
            raise SystemExit("Missing authoritative content length; stop before installation.")
        print(f"  compressed bytes: {count}", flush=True)
        return count


if __name__ == "__main__":
    total = 0
    for path, expected in zip(PATHS, EXPECTED):
        count = size(path)
        if count != expected:
            raise SystemExit("Public artifact size differs from the independently confirmed size; stopping.")
        total += count
    if total > 270_000_000:
        raise SystemExit("Primary dependency budget exceeded; no archives downloaded.")
    print(f"Six primary archives, compressed bytes: {total}")
