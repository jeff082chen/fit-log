"""Private Mac recovery: never export credentials or a backup key to Git."""

from pathlib import Path, PurePosixPath
import sys, os, hashlib, tempfile, shutil, tarfile, sqlite3, json, subprocess as sp, plistlib, time
from contextlib import closing

HOME = Path.home()
W = HOME / ".local/share/webmaster"
KEY = W / "ops/backup.key"
FILES = {
    a + ".age"
    for a in (
        "fit.dump",
        "fit.roles",
        "vocab.dump",
        "vocab.roles",
        "sites.tar",
        "runtime.tar",
    )
}
AGENTS = [
    "local.webmaster." + s
    for s in ("backup", "recovery", "fit-api", "ai-usage", "mobile", "tailscale")
] + ["ai.hermes.gateway"]
PROFILES = [".hermes", ".hermes/profiles/webmaster", ".hermes/profiles/nutrition"]
REQUIRED = [
    "fit-api/webworker.py",
    "fit-api/webapi.py",
    "food/food.py",
    "garmin-runtime/garmin_local.py",
    "tfda20.json",
    "ai-usage/index.html",
    "ai-usage/usage.py",
    "fit-api-state/requests.db",
    "ops/recover.sh",
    "ops/backup.sh",
    "ops/restore-check.sh",
    "ops/vault.py",
    "ops/sources/versions.json",
    "ops/sources/fit-log.tar",
    "ops/sources/daily-vocab.tar",
    "ops/sources/local/LOCAL-DEPLOYMENT.md",
    "ops/sources/food.lock",
]


def need(ok, why):
    if not ok:
        raise ValueError(why)


def safe(name):
    p = PurePosixPath(name)
    need(
        bool(p.parts) and not p.is_absolute() and ".." not in p.parts,
        "unsafe archive path",
    )
    return p


def digest(f):
    h = hashlib.sha256()
    with f.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def verify(folder):
    need(folder.is_dir() and not folder.is_symlink(), "not a backup directory")
    seen = set()
    manifest = folder / "CHECKSUMS"
    need(not manifest.is_symlink(), "unsafe manifest")
    for line in manifest.read_text().splitlines():
        sig, fn = line.split("  ", 1)
        p = folder / fn
        need(
            fn in FILES
            and fn not in seen
            and not p.is_symlink()
            and p.is_file()
            and digest(p) == sig,
            "invalid backup checksum or file",
        )
        seen.add(fn)
    need(seen == FILES, "requires a complete v2 backup")


def integrity(db):
    need(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "SQLite integrity")


def snapshot(src, dest):
    start = time.monotonic()

    def tick(*args):
        if time.monotonic() - start > 90:
            raise TimeoutError("SQLite busy")

    with (
        closing(sqlite3.connect(src.as_uri() + "?mode=ro", uri=True)) as reader,
        closing(sqlite3.connect(dest)) as writer,
    ):
        reader.backup(writer, pages=512, progress=tick)
        writer.execute("pragma journal_mode=delete")
        integrity(writer)


def sources(out):
    # Explicit manual export only. A login service need not access Desktop.
    out.mkdir(mode=0o700)
    versions = {}
    for name in ["daily-vocab", "fit-log"]:
        repo = HOME / "Desktop/webmaster" / name
        sha = sp.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip()
        sp.run(
            ["git", "archive", "--format=tar", "-o", str(out / (name + ".tar")), sha],
            cwd=repo,
            check=True,
        )
        versions[name] = sha
    local = HOME / "Desktop/webmaster/local"
    (out / "local").mkdir()
    for name in [
        "LOCAL-DEPLOYMENT.md",
        "MIGRATION.md",
        "setup-anthropic.command",
        "setup-garmin.command",
    ]:
        shutil.copy2(local / name, out / "local" / name)
    shutil.copytree(
        local / "ai-usage",
        out / "local/ai-usage",
        ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"),
    )
    with (out / "food.lock").open("w") as f:
        sp.run(
            [
                os.environ.get("UV_BIN")
                or str(
                    HOME / ".local/bin/uv"
                    if (HOME / ".local/bin/uv").is_file()
                    else "/opt/homebrew/bin/uv"
                ),
                "pip",
                "freeze",
                "--python",
                str(W / "foodenv/bin/python"),
            ],
            stdout=f,
            check=True,
        )
    (out / "versions.json").write_text(json.dumps(versions, indent=2))
    print(versions)


def paths():
    for n in [
        "fit-api",
        "fit-api-state/requests.db",
        "food",
        "garmin-runtime",
        "tfda20.json",
        "ai-usage",
        "ops/sources",
    ]:
        yield W / n
    for folder in ("family-runtime", "family-state"):
        if (W / folder).is_dir():
            yield W / folder
    if (W / "garmin.binding").is_file():
        yield W / "garmin.binding"
    for mask in ("*.sh", "*.py"):
        yield from (W / "ops").glob(mask)
    for n in AGENTS:
        yield HOME / "Library/LaunchAgents" / (n + ".plist")
    for rel in PROFILES:
        base = HOME / rel
        for n in [
            "config.yaml",
            "SOUL.md",
            "memories",
            "scripts",
            "skills",
            "cron",
            "plugins",
            "hooks",
            "price-watches",
            "fit-usage.jsonl",
        ]:
            if (base / n).exists():
                yield base / n
        for n in ("state.db", "projects.db", "kanban.db"):
            if (base / n).exists():
                yield base / n


def pack(dest):
    with (
        tempfile.TemporaryDirectory(dir=dest.parent) as tmp,
        tarfile.open(dest, "w:gz", dereference=True) as archive,
    ):
        for top in paths():
            for p in sorted(top.rglob("*")) if top.is_dir() else [top]:
                if (
                    p.is_symlink()
                    or p.is_dir()
                    or "__pycache__" in p.parts
                    or p.name
                    in [
                        ".DS_Store",
                        "auth.json",
                        "backup.key",
                        "ticker_heartbeat",
                        "ticker_last_success",
                    ]
                    or p.name.startswith(".env")
                    or p.name.endswith(
                        (
                            ".lock",
                            ".pyc",
                            "-wal",
                            "-shm",
                            "-journal",
                            ".sock",
                            ".pid",
                            ".key",
                        )
                    )
                    and p.name != "food.lock"
                ):
                    continue
                need(p.is_file() and p.resolve() == p, "unsafe runtime path")
                f = p
                if p.suffix in (".sqlite", ".sqlite3", ".db"):
                    f = Path(tmp) / "snapshot.db"
                    snapshot(p, f)
                archive.add(f, arcname=str(p.relative_to(HOME)), recursive=False)
                if f != p:
                    f.unlink()


def unpack(file, dest):
    with tarfile.open(file, "r:*") as a:
        for member in a:
            target = dest / safe(member.name)
            if member.isdir():
                target.mkdir(exist_ok=True, parents=True)
                continue
            need(member.isfile(), "non-regular entry")
            target.parent.mkdir(parents=True, exist_ok=True)
            src = a.extractfile(member)
            if src is None:
                raise ValueError("missing data")
            with src, target.open("xb") as out:
                shutil.copyfileobj(src, out)
            target.chmod(0o700 if member.mode & 0o111 else 0o600)


def check(base):
    w = base / ".local/share/webmaster"
    for path in REQUIRED:
        need((w / path).stat().st_size > 0, path)
    for label in AGENTS:
        pl = base / "Library/LaunchAgents" / (label + ".plist")
        need(plistlib.loads(pl.read_bytes())["Label"] == label, label)
    for rel in PROFILES:
        for name in ["state.db", "config.yaml", "SOUL.md"]:
            need((base / rel / name).is_file(), name)
    jobs = json.loads((base / PROFILES[1] / "cron/jobs.json").read_text())["jobs"]
    need(all(j.get("id") for j in jobs) and len(jobs) > 0, "missing jobs")
    for j in jobs:
        if j.get("script"):
            need(
                (base / PROFILES[1] / "scripts" / safe(j["script"])).is_file(),
                "missing job script",
            )
    dbs = list(base.rglob("*.db"))
    for p in dbs:
        with closing(
            sqlite3.connect(p.as_uri() + "?mode=ro&immutable=1", uri=True)
        ) as db:
            integrity(db)
    need((base / PROFILES[2] / "fit-usage.jsonl").exists(), "missing usage")
    print("SQLite OK:", len(dbs), "jobs:", len(jobs), "launch agents:", len(AGENTS))


def extract(folder, out, key):
    verify(folder)
    out.mkdir(mode=0o700)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        for part, dest in [("runtime", out), ("sites", out / ".local/share/webmaster")]:
            archive = Path(tmp) / (part + ".tar")
            sp.run(
                [
                    "age",
                    "-d",
                    "-i",
                    str(key),
                    "-o",
                    str(archive),
                    str(folder / (part + ".tar.age")),
                ],
                check=True,
            )
            unpack(archive, dest)
    check(out)
    w = out / ".local/share/webmaster"
    src = w / "ops/sources"
    desk = out / "Desktop/webmaster"
    for n in ["daily-vocab", "fit-log"]:
        unpack(src / (n + ".tar"), desk / n)
        need((desk / n / "automation/jobs.json").is_file(), "missing automation")
        need((w / "stage/web" / n / "index.html").is_file(), "missing site")
    shutil.copytree(src / "local", desk / "local")
    for name in [
        "stage/.env",
        "stage/compose.yaml",
        "stage/fit.Caddyfile",
        "stage/vocab.Caddyfile",
    ]:
        need((w / name).is_file(), name)
    print(
        "Sites and source archives OK. Databases remain encrypted in original backup."
    )


def drive(path):
    path = path.resolve()
    need(
        path.is_dir()
        and Path("/Volumes") in path.parents
        and path.stat().st_dev != HOME.stat().st_dev,
        "choose a mounted separate volume",
    )
    return path


def copy(folder, path):
    verify(folder)
    target = drive(path) / "webmaster-backups"
    need(not target.is_symlink(), "unsafe destination")
    target.mkdir(exist_ok=True)
    final = target / folder.name
    need(not final.exists(), "destination exists")
    with tempfile.TemporaryDirectory(dir=target) as t:
        p = Path(t) / "copy"
        p.mkdir()
        for n in FILES | {"CHECKSUMS"}:
            shutil.copyfile(folder / n, p / n)
        verify(p)
        p.rename(final)
    print("Verified", final)


if __name__ == "__main__":
    os.umask(0o077)
    op = sys.argv[1]
    a = [Path(s).absolute() for s in sys.argv[2:]]
    if op == "export":
        sources(*a)
    elif op == "pack":
        pack(*a)
    elif op == "verify":
        verify(*a)
    elif op == "extract":
        extract(a[0], a[1], a[2] if len(a) > 2 else KEY)
    elif op == "copy":
        copy(*a)
    elif op == "test":
        with tempfile.TemporaryDirectory(dir=a[0].parent) as tmp:
            extract(a[0], Path(tmp) / "home", KEY)
    else:
        sys.exit("export|pack|verify|extract|copy|test")
