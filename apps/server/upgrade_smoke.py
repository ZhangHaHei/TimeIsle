"""Serve a throwaway instance, then run the actual web clients against it."""
import argparse
import os
import subprocess
import tempfile

from fastapi.staticfiles import StaticFiles
from test_workspace import Server


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--images", action="store_true")
    parser.add_argument("--files", action="store_true")
    parser.add_argument("--originals", action="store_true")
    parser.add_argument("--center", action="store_true")
    parser.add_argument("--capture-cache", action="store_true")
    parser.add_argument("--project-focus", action="store_true")
    parser.add_argument("--study", action="store_true")
    parser.add_argument("--record-delta", action="store_true")
    parser.add_argument("--recurring", action="store_true")
    parser.add_argument("--manager", action="store_true")
    parser.add_argument("--shared-browser", action="store_true")
    parser.add_argument("--profiles", action="store_true")
    parser.add_argument("--trash", action="store_true")
    parser.add_argument("--search", action="store_true")
    parser.add_argument("--large-workspace", action="store_true")
    parser.add_argument("--collection", action="store_true")
    parser.add_argument("--timers", action="store_true")
    parser.add_argument("--windows-timers", action="store_true")
    parser.add_argument("--background-timers", action="store_true")
    options = parser.parse_args()
    script = "tests/manager.mjs" if options.manager else (
        "tests/images.mjs" if options.images else "tests/upgrade.mjs"
    )
    if options.profiles:
        script = "tests/localProfiles.mjs"
    if options.shared_browser:
        script = "tests/sharedBrowser.mjs"
    if options.timers or options.windows_timers:
        script = "tests/timerConflict.mjs"
    if options.background_timers:
        script = "tests/backgroundTimers.mjs"
    if options.files:
        script = "tests/files.mjs"
    if options.originals:
        script = "tests/originals.mjs"
    if options.center:
        script = "tests/fileCenter.mjs"
    if options.capture_cache:
        script = "tests/captureCache.mjs"
    if options.project_focus:
        script = "tests/projectFocus.mjs"
    if options.study:
        script = "tests/study.mjs"
    if options.recurring:
        script = "tests/recurring.mjs"
    if options.collection:
        script = "tests/collection.mjs"
    if options.search:
        script = "tests/search.mjs"
    if options.large_workspace:
        script = "tests/largeSync.mjs"
    if options.trash:
        script = "tests/trash.mjs"
    with tempfile.TemporaryDirectory() as root:
        server = Server(root)
        server.api.mount("/", StaticFiles(directory="apps/client/dist", html=True))
        with server:
            env = dict(
                os.environ, SMOKE_URL=server.url, SMOKE_KEY=server.keys[0], OTHER_KEY=server.keys[1]
            )
            if options.profiles:
                env["SECOND_SPACE_KEY"] = server.keys[2]
            command = ["node", script]
            if options.record_delta:
                command = ["node", "--import", "tsx", "tests/recordDelta.mjs"]
            if options.windows_timers:
                if script != "tests/timerConflict.mjs":
                    parser.error("--windows-timers requires the dedicated timer scenario")
                command.append("--windows")
            timeout = 240 if options.background_timers or options.originals or options.large_workspace else 100
            subprocess.run(command, env=env, check=True, timeout=timeout)
