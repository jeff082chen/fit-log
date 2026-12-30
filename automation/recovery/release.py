"""Mac-only, manual, validated private website releases. No database changes."""

import argparse
import ctypes
import datetime
import fcntl
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, unquote
from urllib.request import urlopen

SITES = {"daily-vocab": 8081, "fit-log": 8082, "family": 8082}
STAGE = Path.home() / ".local/share/webmaster/stage"
SRC = Path.home() / "Desktop/webmaster"


class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = set()

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "link", "img"):
            ref = dict(attrs).get("href" if tag == "link" else "src")
            if ref and not urlsplit(ref).scheme and not ref.startswith(("//", "#")):
                self.refs.add(ref)


def validate(web):
    if web.is_symlink():
        raise ValueError(web)
    for site in SITES:
        root = web / site
        if root.is_symlink() or not root.is_dir():
            raise ValueError(root)
        for p in root.rglob("*"):
            if (
                p.is_symlink()
                or p.name.startswith(".")
                or p.suffix in (".key", ".pem", ".sql", ".map", ".db")
            ):
                raise ValueError(p)
            if p.suffix in (".html", ".js", ".json") and re.search(
                rb"https://[a-z0-9]{20}\.supabase\.co", p.read_bytes()
            ):
                raise ValueError(f"cloud URL: {p}")
        required = {"index.html", "sw.js", "manifest.webmanifest"}
        for html in root.rglob("*.html"):
            parser = Assets()
            parser.feed(html.read_text())
            if html == root / "index.html" and not any(
                urlsplit(r).path.endswith(".js") for r in parser.refs
            ):
                raise ValueError(f"{site}: missing script")
            for ref in parser.refs:
                url = urljoin("/" + html.relative_to(web).as_posix(), ref)
                path = unquote(urlsplit(url).path)
                if not path.startswith("/" + site + "/") or ".." in Path(path).parts:
                    raise ValueError(path)
                required.add(path[len(site) + 2 :])
        for name in required:
            p = root / name
            if not p.is_file() or not p.stat().st_size:
                raise ValueError(f"missing asset: {p}")
        json.loads((root / "manifest.webmanifest").read_text())
        entries = (
            [root / "js/config.js"]
            if site == "daily-vocab"
            else [root / n for n in required if n.endswith(".js") and n != "sw.js"]
        )
        if not any(
            p.is_file()
            and all(
                t in p.read_text()
                for t in ("window.location.origin", "sb_publishable_webmaster_local")
            )
            for p in entries
        ):
            raise ValueError(f"{site}: same-origin settings missing")


def exchange(a, b):
    # Darwin RENAME_SWAP; refuse to fall back to a non-atomic two-step rename.
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renamex_np(os.fsencode(a), os.fsencode(b), 2):
        raise OSError(ctypes.get_errno(), f"cannot exchange {a} with {b}")


def switch(live, version, probe):
    validate(version)
    validate(live)
    done = []
    try:
        for name in SITES:
            exchange(live / name, version / name)
            done.append(name)
        probe()
    except BaseException:
        for name in reversed(done):
            exchange(live / name, version / name)
        raise


def smoke():
    for site, port in SITES.items():
        root = STAGE / "web" / site
        origin = f"http://127.0.0.1:{port}"
        files = ["index.html", "sw.js", "manifest.webmanifest"]
        if (root / "release.txt").is_file():
            files.append("release.txt")
        if site == "daily-vocab":
            files += ["js/config.js", "supabase.js"]
        else:
            files += re.findall(
                rf'src="/{site}/([^"?]+\.js)"', (root / "index.html").read_text()
            )
        for name in files:
            url = f"{origin}/{site}/" + ("" if name == "index.html" else name)
            for attempt in range(5):
                with urlopen(url, timeout=6) as response:
                    if (
                        response.url == url
                        and response.read() == (root / name).read_bytes()
                    ):
                        break
                time.sleep(0.3)
            else:
                raise RuntimeError("served file mismatch: " + url)
        with urlopen(origin + "/auth/v1/health", timeout=6) as response:
            if not json.load(response).get("version"):
                raise RuntimeError("auth unavailable: " + site)
        print(site, "HTTP + auth OK")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("check", "publish", "rollback", "status"))
    parser.add_argument("version", nargs="?")
    args = parser.parse_args()
    if (args.mode == "rollback") != bool(args.version) or (
        args.version and not re.fullmatch(r"\d{8}-\d{6}-\d{6}", args.version)
    ):
        parser.error(
            "rollback requires exactly one version ID; other commands take none"
        )
    os.umask(0o077)
    live = STAGE / "web"
    history = STAGE / "rollback"
    history.mkdir(exist_ok=True)
    with (STAGE / ".release.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        validate(live)
        smoke()
        if args.mode == "status":
            print(
                "retained slots:",
                *[p.name for p in sorted(history.iterdir()) if p.is_dir()],
            )
            return
        if args.mode == "rollback":
            slot = history / args.version
        else:
            tag = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            slot = history / tag
            with tempfile.TemporaryDirectory(dir=STAGE, prefix=".candidate-") as temp:
                dst = Path(temp) / "new"
                for site in ("daily-vocab", "fit-log"):
                    if site == "fit-log":
                        subprocess.run(
                            ["npm", "run", "typecheck"], cwd=SRC / site, check=True
                        )
                    subprocess.run(["npm", "test"], cwd=SRC / site, check=True)
                subprocess.run(
                    [
                        "bash",
                        SRC / "fit-log/automation/recovery/rebuild.sh",
                        dst,
                        live / "daily-vocab/supabase.js",
                    ],
                    check=True,
                )
                web = dst / "web"
                for site in SITES:
                    (web / site / "release.txt").write_text(tag + "\n")
                sw = web / "daily-vocab/sw.js"
                text = sw.read_text()
                if text.count("const VERSION = 'vocab-tailnet-") != 1:
                    raise ValueError("missing Daily Vocab cache version")
                sw.write_text(
                    text.replace(
                        "const VERSION = 'vocab-tailnet-",
                        f"const VERSION = 'vocab-tailnet-{tag}-",
                    )
                )
                validate(web)
                # Keep stale PWA entry points working, without replacing new files.
                for site in ("fit-log", "family"):
                    for p in [
                        *(live / site).glob("assets/*"),
                        *(live / site).glob("workbox-*.js"),
                    ]:
                        dest = web / p.relative_to(live)
                        if p.is_file() and not dest.exists():
                            shutil.copy2(p, dest)
                validate(web)
                for src in (
                    SRC / "daily-vocab/js/config.js",
                    SRC / "fit-log/src/data/supabase.ts",
                ):
                    ids = re.findall(
                        rb"https://([a-z0-9]{20})\.supabase\.co", src.read_bytes()
                    )
                    for p in web.rglob("*"):
                        if p.suffix in (".html", ".js", ".json") and any(
                            i in p.read_bytes() for i in ids
                        ):
                            raise ValueError(f"cloud project reference: {p}")
                if args.mode == "check":
                    print("candidate OK; production unchanged")
                    return
                web.rename(slot)
        try:
            switch(live, slot, smoke)
        except BaseException:
            smoke()
            raise
        print("verified; reverse using: bash stage/build.sh rollback", slot.name)


if __name__ == "__main__":
    main()
