"""Read-only HEAD to the immutable RN/Hermes public artifacts; no archive is downloaded."""
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

RN, HERMES = "0.88.2", "260318099.0.5"
ORIGINS = ("repo.reactnative.dev", "repo1.maven.org", "repo.maven.apache.org")
EXPECTED = [100978789, 32044469, 39463291, 32024545, 31849331, 25383472]
PATHS = [
    f"com/facebook/react/react-native-artifacts/{RN}/react-native-artifacts-{RN}-reactnative-{kind}-{build}.tar.gz"
    for kind in ("core", "dependencies") for build in ("debug", "release")
] + [f"com/facebook/hermes/hermes-ios/{HERMES}/hermes-ios-{HERMES}-hermes-ios-{build}.tar.gz"
     for build in ("debug", "release")]


class PublicHeadRedirect(HTTPRedirectHandler):
    """Never forward credentials or downgrade from an approved https artifact origin."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlparse(newurl)
        if target.scheme != "https" or target.hostname not in ORIGINS:
            raise ValueError("Unexpected redirect; archive not read")
        return Request(newurl, method="HEAD")


def size(path):
    last = None
    for origin in ORIGINS:
        try:
            req = Request(f"https://{origin}/maven2/{path}", method="HEAD")
            with build_opener(PublicHeadRedirect()).open(req, timeout=8) as res:
                count = int(res.headers["Content-Length"])
                if res.status != 200 or count <= 0:
                    raise ValueError(f"unavailable artifact (status {res.status}, size {count})")
                return count
        except (OSError, ValueError, TypeError) as error:
            last = error
    raise SystemExit(f"Missing authoritative HEAD for {path.rsplit('/',1)[-1]}: {last}")


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=6) as workers:
        sizes = list(workers.map(size, PATHS))
    for path, count in zip(PATHS, sizes):
        print(path.rsplit("/", 1)[-1], count)
    print("Six primary archives, compressed bytes:", sum(sizes))
    if sizes != EXPECTED or sum(sizes) > 270_000_000:
        raise SystemExit("Public artifact size differs from the reviewed archive set; no archives downloaded.")
