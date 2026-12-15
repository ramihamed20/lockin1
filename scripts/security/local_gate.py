"""Sequential checks. No publication, remote targets or production credentials."""
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from bundle import digest, verify
from lock_images import pin

ROOT = Path.cwd()
RUN = "lockin-check-" + secrets.token_hex(6)
OUT = Path.home() / "lockin-security-results" / RUN
OUT.mkdir(parents=True, mode=0o700)
results = {}
state = {"run": RUN, "release": "HOLD", "checks": results}
base = {k: os.environ[k] for k in ("PATH", "HOME", "LANG") if k in os.environ}
if os.name == "nt":
    # Windows network libraries and native subprocesses need the OS directory.
    base.update(SystemRoot=os.environ["SystemRoot"], TEMP=tempfile.gettempdir(),
                TMP=tempfile.gettempdir(), PYTHONUTF8="1")
base.update(CI="1", NODE_OPTIONS="--max-old-space-size=1536", COMPOSE_PARALLEL_LIMIT="1",
            TEST_DB_PASSWORD=secrets.token_hex(32), TEST_IMAGE=RUN + "-tests",
            SEMGREP_SEND_METRICS="off", DOCKER_HOST="unix:///var/run/docker.sock")


def execute(*args, cwd=ROOT, env=None, timeout=1800, output=False):
    r = subprocess.run(args, cwd=cwd, env=base | (env or {}), timeout=timeout,
                       stdout=subprocess.PIPE if output else subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, check=True)
    return r.stdout.decode().strip() if output else None


def save():
    state["validation"] = "PASS" if results and all(
        v["status"] == "pass" for v in results.values()) and state.get("finished") else "HOLD"
    (OUT/"results.json").write_text(json.dumps(state, indent=2))
    rows = [f"# Lock-in {RUN}", "", "Production HOLD", "", "| Check | Status | Seconds |",
            "|---|---|---|"]
    rows += [f"| {k} | {v['status']} | {v['seconds']} |" for k,v in results.items()]
    rows += ["", "## Independent release blockers", ""]
    rows += ["- "+b for b in state.get("manual_release_blockers",[])]
    (OUT/"report.md").write_text("\n".join(rows)+"\n")


def check(name, fn=None, reason="prerequisite unavailable"):
    start = time.monotonic()
    status = "blocked"
    if fn:
        try:
            fn()
            status, reason = "pass", ""
        except FileNotFoundError:
            reason = "missing executable or input"
        except subprocess.CalledProcessError as e:
            status, reason = "fail", f"exit {e.returncode}"
        except Exception as e:
            status, reason = "fail", type(e).__name__
    results[name] = dict(status=status, reason=reason, seconds=round(time.monotonic()-start, 3))
    print(name, status, reason, flush=True)
    save()
    return status == "pass"


def commands(name, lines, available=True, **kwargs):
    return check(name, (lambda: [execute(*line, **kwargs) for line in lines]) if available else None)


def source():
    if not all((ROOT/p).exists() for p in ("backend/manage.py","frontend/pnpm-lock.yaml",".git")):
        raise ValueError("Full checkout required")
    git = lambda *args: execute("git", *args, output=True)
    if (git("branch","--show-current") != "0.1.6" or git("status","--porcelain")
            or git("rev-parse","--is-shallow-repository") != "false"):
        raise ValueError("Clean full branch required")
    state["commit"] = git("rev-parse","HEAD")


def resources():
    if sys.platform != "linux" or os.getenv("LOCKIN_ISOLATED_TEST_HOST") != "yes" or os.geteuid() == 0:
        raise RuntimeError("Dedicated disposable host required")
    if shutil.disk_usage(ROOT).free < 12 * 1024**3 or shutil.disk_usage(OUT).free < 12 * 1024**3:
        raise RuntimeError("Disk reserve")
    mem = int(Path("/proc/meminfo").read_text().split("MemAvailable:")[1].split()[0])
    if mem < 2600000:
        raise RuntimeError("Memory reserve")


def rejection(fn):
    try:
        fn()
    except (ValueError, subprocess.CalledProcessError):
        return
    raise RuntimeError("Invalid artifact accepted")


def signing(folder, commit):
    # Ephemeral keys and the test-only purpose cannot authorize any deployment.
    with tempfile.TemporaryDirectory() as d:
        password = {"COSIGN_PASSWORD": secrets.token_urlsafe(32)}
        for key in ("fixture","other"):
            execute("cosign","generate-key-pair","--output-key-prefix",key,cwd=d,env=password)
        key = Path(d)/"fixture.pub"
        manifest = folder/"manifest.json"
        sig = folder/"manifest.sig"
        execute("cosign","sign-blob","--yes","--tlog-upload=false","--key",str(Path(d)/"fixture.key"),
                "--output-signature",str(sig),str(manifest),env=password)
        def test():
            verify(folder,key,commit,"test")
        test()
        rejection(lambda: verify(folder,Path(d)/"other.pub",commit,"test"))
        rejection(lambda: verify(folder,key,commit))
        saved = sig.read_bytes()
        sig.unlink()
        try:
            rejection(test)
        finally:
            sig.write_bytes(saved)
        original = manifest.read_bytes()
        try:
            manifest.write_bytes(original+b" ")
            rejection(test)
        finally:
            manifest.write_bytes(original)
        for name in ("edge.spdx.json", "backend.tar"):
            path = folder / name
            size = path.stat().st_size
            try:
                with path.open("ab") as stream:
                    stream.write(b"x")
                rejection(test)
            finally:
                with path.open("r+b") as stream:
                    stream.truncate(size)
        test()
        shutil.copy(key, folder/"fixture.pub")


def offline_fixture():
    """Exercise the verifier even when the Docker image gate is blocked."""
    with tempfile.TemporaryDirectory() as d:
        folder = Path(d)
        commit = "a" * 40
        images = {}
        for role in ("backend", "edge"):
            image = {"id": "sha256:" + "1" * 64}
            for suffix in ("tar", "spdx.json"):
                path = folder / f"{role}.{suffix}"
                path.write_bytes(f"synthetic {role} {suffix}".encode())
                image[suffix] = digest(path)
            images[role] = image
        record = dict(repository="ramihamed20/lockin1", branch="0.1.6", purpose="test",
                      commit=commit, production=False, images=images)
        (folder / "manifest.json").write_text(json.dumps(record, sort_keys=True))
        signing(folder, commit)


def main():
    check("cosign-synthetic", offline_fixture)
    print(OUT, flush=True)
    py = sys.executable
    for suite in ("delivery","admission","local_gate"):
        commands(suite, [[py,f"scripts/security/test_{suite}.py"]])
    commands("frontend-policy", [["node","--test","frontend/check-public-build.test.mjs",
                                  "scripts/security/cache-policy.test.mjs"]])
    def benchmark():
        state["cache_policy_benchmark"] = json.loads(execute(
            "node","scripts/security/cache-benchmark.mjs",output=True))
    check("cache-policy-performance",benchmark)
    check("route-reproducibility", inventory)
    clean = check("full-source", source)
    if not clean:
        state["source_note"] = "Clean full non-shallow 0.1.6 checkout required"
    isolated = check("resource-isolation", resources)
    ready = clean and isolated
    for label, line in [
        ("gitleaks",["gitleaks","git","--redact","--log-opts=--all","."]),
        ("semgrep",["semgrep","scan","--config","p/python","--config","p/javascript","--metrics=off","--jobs","1","--error","--strict","backend","frontend/src"]),
        ("bandit",["bandit","-r","backend","-ll","-x","tests"]),
        ("pip-audit",["pip-audit","backend","--strict"]),
    ]:
        commands(label,[line],ready)
    docker = commands("docker", [["docker","compose","version"],["docker","info"]])
    with tempfile.TemporaryDirectory(prefix=RUN) as d:
        work = Path(d)
        if ready:
            execute("git","checkout-index","--all","--prefix="+str(work)+"/")
        fe = work/"frontend"
        installed = commands("frontend-install",[["pnpm","install","--frozen-lockfile"]], ready,cwd=fe)
        commands("pnpm-audit",[["pnpm","audit","--audit-level","high"]],installed,cwd=fe)
        if (fe/"package-lock.json").is_file():
            commands("npm-audit",[["npm","audit","--audit-level=high"]],installed,cwd=fe)
        else:
            state["npm-audit"] = "Not applicable without npm lockfile. pnpm audit is mandatory."
        commands("frontend-suite",[["pnpm","test"],["pnpm","run","typecheck"]],installed,cwd=fe)
        commands("browser",[["pnpm","run","build:e2e"],["pnpm","run","test:e2e","--workers=1"]],
                 installed,cwd=fe,timeout=3600)
        commands("bundle-budget",[["pnpm","run","build"],["pnpm","run","check:bundle"]],installed,cwd=fe)
        if ready:
            # Tests and dependency installation may have written into the checkout.
            # Build exclusively from a second clean copy of tracked input.
            work = work/"clean-build"
            work.mkdir()
            execute("git","checkout-index","--all","--prefix="+str(work)+"/")
        def lock_inputs():
            state["base_images"] = pin(work, os.environ["LOCKIN_APPROVED_BASES"])
        locked = check("trusted-bases",lock_inputs if ready else None)
        containers(work, ready and docker and locked)
    state["manual_release_blockers"] = [
        "six-role authorization review", "passive browser and HTTP security review",
        "device performance", "recovery drill", "trusted staging admission"
    ]
    state["finished"] = True
    save()
    return 0 if state["validation"] == "PASS" else 1


def inventory():
    generated = execute(sys.executable,"scripts/security/api_inventory.py",output=True)
    if generated.splitlines() != Path("docs/security/API_SECURITY_MATRIX.md").read_text(encoding="utf-8").strip().splitlines():
        raise ValueError("Inventory drift")


def containers(work, enabled):
    compose = ["docker","compose","-p",RUN,"-f",str(work/"scripts/security/compose.test.yaml")]
    built = []
    started = False
    manifest = dict(repository="ramihamed20/lockin1",branch="0.1.6",purpose="test",
                    commit=state.get("commit"),production=False,images={})

    def build(role, path, context, extra=()):
        resources()
        image = RUN+"-"+role
        execute("docker","build","--file",path,"--tag",image,*extra,context,cwd=work)
        built.append(image)

    try:
        runner = check("test-image", (lambda: build("tests","scripts/security/Dockerfile.test",".")) if enabled else None)
        started = runner
        db = commands("postgres-18.4", [compose+["up","--wait","--wait-timeout","90","db"]],runner)
        run = compose+["run","--rm","--no-deps","-T","tests","python"]
        commands("django-deploy",[run+["../scripts/security/check_django.py"]],db)
        def routes():
            raw = execute(*run,"-c","import os,runpy; os.chdir('/tmp'); runpy.run_path('/src/scripts/security/runtime_routes.py'); print(open('route-policy.json').read())",output=True)
            rows = json.loads(raw[raw.index("["):])
            (OUT/"route-policy.json").write_text(json.dumps(rows,indent=2))
            state["registrations"] = len(rows)
        check("runtime-routes",routes if db else None)
        pytest = run+["-m","pytest","-p","no:cacheprovider","-q","--tb=short"]
        commands("api-and-concurrency",[pytest+["--no-cov","apps/content/tests/test_security_boundaries.py",
                 "apps/content/tests/test_catalog_workspace.py"]],db)
        # Default test settings omit the opt-in wallet app. Use a fresh test DB.
        commands("wallet-postgres", [pytest+["--ds=config.settings.wallet2_test",
                 "--no-cov", "apps/wallet2"]], db, timeout=3600)
        migrations = ["apps/"+part+".py" for part in ("focus/tests/test_lofi_scene_migration",
                      "study_plans/tests/test_foundation_migration","payments/tests/test_revenue_index_migration")]
        commands("django-suite",[pytest+["--ignore="+p for p in migrations],
                                 pytest+["--no-cov",*migrations]],db,timeout=5400)
        if started:
            execute(*compose,"down","--timeout","15")
            started = False
        args = []
        for k,v in dict(APP_VERSION=state.get("commit"), SUPPORT_EMAIL="support@lockin.example.test",
                        LEGAL_ENTITY="Lock-in Test",LEGAL_JURISDICTION="Libya",POLICY_VERSION="test-v1",
                        OFFLINE_LEASE_PUBLIC_KEY="O2onvM62pC1io6jQKm8Nc2UyFXcd4kOmOsBIoYtZ2ik=").items():
            args += ["--build-arg",f"VITE_{k}={v}"]
        for role in ("backend","edge"):
            image = RUN+"-"+role
            def prepare():
                if role == "backend":
                    build(role,"backend/Dockerfile","backend")
                else:
                    build(role,"frontend/Dockerfile",".",args)
                metadata = json.loads(execute("docker","image","inspect",image,output=True))[0]
                if metadata["Config"]["User"] != "10001:10001":
                    raise ValueError("Runtime UID")
                archive = OUT/(role+".tar")
                execute("docker","image","save","-o",str(archive),image)
                manifest["images"][role] = {"id":metadata["Id"],"tar":digest(archive),"bytes":metadata["Size"]}
            built_ok = check(role+"-build",prepare if enabled else None)
            commands(role+"-trivy",[["trivy","image","--image-src","docker","--scanners","vuln",
                    "--severity","HIGH,CRITICAL","--exit-code","1",image]],built_ok)
            def sbom():
                path = OUT/(role+".spdx.json")
                execute("syft","docker:"+image,"-o","spdx-json="+str(path))
                if not json.loads(path.read_text()).get("packages"):
                    raise ValueError("Empty SBOM")
                manifest["images"][role]["spdx.json"] = digest(path)
            check(role+"-sbom",sbom if built_ok else None)
            commands(role+"-runtime", [["docker","run","--rm","--network=none","--read-only",
                "--cap-drop=ALL","--security-opt=no-new-privileges","--memory=256m","--cpus=1",
                "--pids-limit=64","--entrypoint","/bin/sh",image,"-ec",
                'test "$(id -u)" = 10001 && test ! -e /var/run/docker.sock && grep -Eq "^NoNewPrivs:[[:space:]]+1" /proc/self/status && grep -Eq "^CapEff:[[:space:]]+0+$" /proc/self/status && grep -Eq " / [^ ]*ro(,| )" /proc/mounts']],built_ok)
        if len(manifest["images"]) == 2:
            (OUT/"manifest.json").write_text(json.dumps(manifest,sort_keys=True))
        check("cosign-fixture", (lambda: signing(OUT, state["commit"])) if all(
            results[r+"-"+k]["status"]=="pass" for r in ("backend","edge") for k in ("build","sbom","trivy","runtime")) else None)
    finally:
        if started:
            commands("cleanup-db",[compose+["down","--timeout","15"]])
        for image in built:
            commands("cleanup-"+image,[["docker","image","rm",image]])
        for role in ("backend","edge"):
            (OUT/(role+".tar")).unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        state["aborted"] = type(exc).__name__
        save()
        sys.exit(2)
