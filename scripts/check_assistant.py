"""Build a disposable Web preview and exercise the Assistant with synthetic data."""

import argparse
from contextlib import contextmanager
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]


def changed_paths(root, base):
    if not re.fullmatch("[0-9a-f]{40}", base):
        return None
    diff = subprocess.run(["git", "diff", "--no-renames", "--name-only", "-z", base, "HEAD", "--"],
                          cwd=root, capture_output=True)
    if diff.returncode:
        return None
    return [os.fsdecode(p) for p in diff.stdout.split(b"\0") if p]


def plan(branch, paths):
    if branch == "release":
        return "full"
    # Exercise both nested dialog flows for changes to their shared or route-specific UI.
    if paths and any(name.startswith(("components/use-modal-dialog.", "components/assistant/",
                                      "components/community/", "public/community-v2/",
                                      "tests/assistant-ui.browser.", "tests/fixtures/assistant-dialog.",
                                      "tests/fixtures/community-dialog.")) for name in paths):
        return "full"
    # Unknown ranges and renames out of runtime paths must keep coverage.
    if paths and all(re.fullmatch(r"(?:docs/.*|[^/]+)\.md", name) for name in paths):
        return "skip"
    return "recovery"


def validate_report(report, build, required, suite):
    cases = report.get("cases", [])
    names = [item["name"] for item in cases]
    registered = report.get("registeredCases", [])
    # Registration and results come from the same driver. Detect accidental deletion in both.
    if len(required) < 17 or len(registered) < 55:
        raise ValueError("Assistant suite dropped below 17 recovery or 55 registered cases")
    selected = None if suite == "full" else required
    targets = set(registered if suite == "full" else required)
    valid = (build and report.get("buildId") == build and report.get("status") == "PASS"
             and report.get("complete") is True and len(set(required)) == len(required)
             and len(registered) == len(set(registered)) and set(required) <= set(registered)
             and "requestedCases" in report and report["requestedCases"] == selected
             and len(names) == len(targets) and set(names) == targets
             and all(report.get(key) == [] for key in ("blocked", "pageErrors", "missingCases", "errors"))
             and all(item.get("status") == "PASS" and item.get("unknown") == [] for item in cases))
    if not valid:
        raise ValueError("Assistant run failed, is incomplete or belongs to another build")


def ports():
    with socket.socket() as web, socket.socket() as api:
        for sock in (web, api):
            sock.bind(("127.0.0.1", 0))
        return web.getsockname()[1], api.getsockname()[1]


@contextmanager
def preview(command, env, cwd):
    # A TCP connection alone may reach an unrelated listener after the port was selected.
    marker = cwd / "public" / f"check-{secrets.token_hex(12)}.txt"
    challenge = secrets.token_hex(24).encode()
    marker.write_bytes(challenge)
    process = subprocess.Popen(command, env=env, cwd=cwd)
    try:
        until = time.monotonic() + 30
        while time.monotonic() < until and process.poll() is None:
            conn = HTTPConnection("127.0.0.1", int(env["PORT"]), timeout=1)
            try:
                conn.request("GET", "/" + marker.name)
                response = conn.getresponse()
                if response.status != 200 or response.read(len(challenge) + 1) != challenge:
                    raise RuntimeError("Listener did not serve the isolated preview")
                break
            except (OSError, HTTPException):
                time.sleep(0.1)
            finally:
                conn.close()
        else:
            raise RuntimeError(f"Preview failed to start (exit {process.poll()})")
        yield process
        if process.poll() is not None:
            raise RuntimeError(f"Preview exited during verification (exit {process.returncode})")
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def run(suite, out):
    required = json.loads((ROOT / "tests/assistant-recovery-cases.json").read_text())
    web, api = ports()
    # Exclude any live server configuration, session variables and caller-provided case filters.
    env = {key: os.environ[key] for key in ("PATH", "HOME", "LANG", "PLAYWRIGHT_BROWSERS_PATH") if key in os.environ}
    env.update(NEXT_PUBLIC_API_BASE_URL=f"http://127.0.0.1:{api}", NEXT_PUBLIC_ASSISTANT_SIMULATED="true",
               NEXT_TELEMETRY_DISABLED="1", COMMUNITY_INTERNAL_ORIGIN="", NPM_CONFIG_USERCONFIG=os.devnull,
               HOSTNAME="127.0.0.1", PORT=str(web), CI="true")
    with tempfile.TemporaryDirectory(prefix="assistant-ui-") as folder:
        root = Path(folder)
        for name in ("app", "components", "lib", "public", "tests"):
            shutil.copytree(ROOT / name, root / name, ignore=shutil.ignore_patterns(".env*", "__pycache__"))
        for name in ("package.json", "package-lock.json", "tsconfig.json", "next-env.d.ts",
                     "next.config.mjs", "middleware.ts", "eslint.config.mjs"):
            shutil.copy2(ROOT / name, root / name)
        subprocess.run(["npm", "ci", "--prefer-offline", "--no-audit", "--no-fund"], env=env, cwd=root, check=True)
        subprocess.run(["npm", "run", "build"], env=env, cwd=root, check=True)
        dist = root / ".next"
        build = (dist / "BUILD_ID").read_text().strip()
        server = dist / "standalone"
        shutil.copytree(root / "public", server / "public")
        shutil.copytree(dist / "static", server / ".next/static")
        with preview(["node", "server.js"], env, server):
            env.update(ASSISTANT_WEB_URL=f"http://127.0.0.1:{web}", ASSISTANT_API_URL=env["NEXT_PUBLIC_API_BASE_URL"],
                       ASSISTANT_BROWSER_OUTPUT=str(out))
            if suite == "recovery":
                env["ASSISTANT_CASES"] = ",".join(required)
            subprocess.run(["node", "tests/assistant-ui.browser.mjs"], env=env, cwd=root, check=True, timeout=900)
        report = json.loads((out / "BROWSER_RESULT.json").read_text())
        validate_report(report, build, required, suite)
        return len(report["cases"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("suite", choices=["plan", "recovery", "full"])
    parser.add_argument("--output", type=Path, help="New output directory for this run")
    args = parser.parse_args()
    if args.suite == "plan":
        print(plan(os.environ.get("GITHUB_BASE_REF"), changed_paths(ROOT, os.environ.get("BASE_SHA", ""))))
        return
    if args.output:
        out = args.output.resolve()
        out.mkdir(mode=0o700, parents=True)
    else:
        folder = ROOT / "coverage"
        folder.mkdir(exist_ok=True)
        out = Path(tempfile.mkdtemp(prefix="assistant-", dir=folder))
    print(f"Assistant {args.suite} results in {out}", flush=True)
    summary = {"suite": args.suite, "status": "FAIL", "sha": os.environ.get("GITHUB_SHA")}
    try:
        summary["passed"] = run(args.suite, out)
        summary["status"] = "PASS"
    finally:
        (out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
        print(json.dumps(summary), flush=True)


if __name__ == "__main__":
    main()
