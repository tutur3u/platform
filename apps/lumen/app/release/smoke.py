"""Check a release executable in a disposable home, without Bun or Git."""
import argparse
import json
import pathlib
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument("executable", type=pathlib.Path)
parser.add_argument("version")
args = parser.parse_args()
binary = args.executable.resolve(strict=True)
client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
with tempfile.TemporaryDirectory(prefix="lumen smoke ") as directory:
    home = pathlib.Path(directory)
    env = {"HOME": directory, "TMPDIR": directory, "PATH": "/usr/bin:/bin"}
    # Loading the current directory's .env would put data in the wrong place.
    (home / ".env").write_text("LUMEN_HOME=unexpected\n")
    assert subprocess.check_output([binary, "--version"], env=env, cwd=home,
                                   timeout=30, text=True).strip() == args.version
    for attempt in range(2):
        child = subprocess.Popen([binary, "start", "--no-open", "--port", "0"],
                                 env=env, cwd=home, stdout=subprocess.DEVNULL)
        try:
            pidfile = home / ".lumen" / "lumen.pid"
            deadline = time.monotonic() + 45
            while not pidfile.exists():
                if child.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("Lumen did not start in the clean home")
                time.sleep(0.2)
            instance = json.loads(pidfile.read_text())
            assert instance["pid"] == child.pid
            duplicate = subprocess.run([binary, "start", "--no-open", "--port", "0"],
                                       cwd=home, env=env, capture_output=True, timeout=25)
            assert duplicate.returncode == 1 and b"already running" in duplicate.stderr
            assert child.poll() is None
            base = "http://127.0.0.1:" + str(instance["port"])
            token = (pidfile.parent / "session-token").read_text().strip()
            headers = {"x-lumen-token": token}
            for path, kind in [("/", "text/html"), ("/assets/app.js", "javascript"),
                               ("/assets/app.css", "text/css"), ("/assets/worker.js", "javascript"),
                               ("/assets/tuturuuu-light.png", "image/png")]:
                with client.open(base + path, timeout=15) as response:
                    assert kind in response.headers["Content-Type"] and response.read(1), path
            try:
                client.open(base + "/api/meta", timeout=5)
                raise AssertionError("Missing authorization check")
            except urllib.error.HTTPError as error:
                assert error.code == 401
            def api(path, data=None):
                req = urllib.request.Request(base + "/api/" + path, data, headers)
                if data:
                    req.add_header("Content-Type", "application/json")
                with client.open(req, timeout=15) as response:
                    return json.load(response)
            assert api("meta")["version"] == args.version
            if attempt == 0:
                api("collections", b'{"name":"Release smoke","fields":[{"key":"title","label":"Title","type":"text"}]}')
            assert any(row["name"] == "Release smoke" for row in api("collections"))
            print(args.version, "restart" if attempt else "first launch", "assets, API, authorization and data OK")
        finally:
            if child.poll() is None:
                child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
                raise
        assert not pidfile.exists()
