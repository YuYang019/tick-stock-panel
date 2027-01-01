"""Build, install and run the real host on a private loopback listener."""

import asyncio
from hashlib import sha256
import os
from pathlib import Path
import secrets
import socket
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path[:0] = [str(REPO), str(REPO / "backend")]


def offline(event, args):
    # No quote provider, telemetry or remote notification from the test host.
    if event == "socket.connect" and isinstance(args[1], tuple):
        if args[1][0] not in {"127.0.0.1", "::1"}:
            raise OSError("weekly desk test server only permits loopback")


async def run(root, args):
    import uvicorn
    from app.config import settings
    from app.extensions.packages import ExtensionPackageStore
    from app.services import preferences
    from examples.weekly_desk.build import build
    from examples.weekly_desk.backend.extension import complete_friday
    from market import seed

    if (
        settings.data_dir.resolve() != root
        or not (settings.static_dir / "index.html").is_file()
    ):
        raise RuntimeError("Expected a fresh data directory and a built frontend/dist")
    friday = complete_friday()
    seed(root, friday)
    preferences.set_onboarding_completed()
    archive = root / "weekly.zip"
    build(archive)
    payload = archive.read_bytes()
    store = ExtensionPackageStore(root)
    preview = store.inspect(payload)
    if preview["errors"]:
        raise RuntimeError(preview["errors"])
    store.install(payload, preview["digest"], preview["revision"])
    print(
        f"Test ZIP {preview['manifest']['version']} sha256={sha256(payload).hexdigest()}",
        flush=True,
    )
    from app.main import app

    # Reject a detached runner before the browser can mutate any lots.
    proof = secrets.token_hex(24)

    @app.middleware("http")
    async def mark_test_host(request, call_next):
        response = await call_next(request)
        response.headers["X-Weekly-Test"] = proof
        return response

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        url = f"http://127.0.0.1:{listener.getsockname()[1]}"
        server = uvicorn.Server(
            uvicorn.Config(
                app, log_level="warning", access_log=False, timeout_keep_alive=60
            )
        )
        task = asyncio.create_task(server.serve(sockets=[listener]))
        process = None
        try:
            while not server.started:
                if task.done():
                    await task
                    raise RuntimeError("Test server did not start")
                await asyncio.sleep(0.1)
            if (
                app.state.managed_extension_versions.get("research.weekly-desk")
                != preview["manifest"]["version"]
            ):
                raise RuntimeError("Installed version mismatch")
            # Exercise the installed close callback before browsing. On a fresh
            # Friday the scheduler can otherwise race the first /priority read:
            # its nonblocking lock either defers the close or seals a new task
            # version in the middle of a mainline research round trip.
            job = app.state.scheduler.get_job("extension:research.weekly-desk.priority")
            if not job or await asyncio.to_thread(job.func) != friday.isoformat():
                raise RuntimeError("Isolated host did not publish the weekly close")
            process = await asyncio.create_subprocess_exec(
                "node",
                "node_modules/@playwright/test/cli.js",
                "test",
                *args,
                cwd=HERE,
                env={
                    **os.environ,
                    "DESK_TEST_URL": url,
                    "DESK_TEST_PROOF": proof,
                    "DESK_FRIDAY": friday.isoformat(),
                },
            )
            code = await process.wait()
            if code == 0:
                # Retain exactly the bytes that went through managed installation.
                output = HERE / "test-results"
                output.mkdir(exist_ok=True)
                (
                    output / f"weekly-desk-v{preview['manifest']['version']}.zip"
                ).write_bytes(payload)
            return code
        finally:
            if process and process.returncode is None:
                process.terminate()
                await process.wait()
            server.should_exit = True
            await task


def main():
    if not (HERE / "node_modules/@playwright/test/cli.js").is_file():
        raise SystemExit("Install the test tools with npm ci in tests/e2e/weekly-desk")
    with TemporaryDirectory(prefix="weekly-e2e-") as tmp:
        root = Path(tmp).resolve()
        # Avoid inheriting API keys, deployed providers or personal data locations.
        keep = {
            "PATH",
            "HOME",
            "LANG",
            "CI",
            "TZ",
            "PLAYWRIGHT_BROWSERS_PATH",
            "CHROMIUM_PATH",
        }
        for key in set(os.environ) - keep:
            del os.environ[key]
        os.environ.update(
            DATA_DIR=str(root),
            TMPDIR=str(root),
            TICKFLOW_ENV_FILE=str(root / ".env"),
            STATIC_DIR=str(REPO / "frontend/dist"),
            BACKTEST_MATRIX_CACHE_PREWARM="false",
            OPENBLAS_NUM_THREADS="1",
            POLARS_MAX_THREADS="3",
        )
        sys.addaudithook(offline)
        return asyncio.run(run(root, sys.argv[1:]))


if __name__ == "__main__":
    sys.exit(main())
