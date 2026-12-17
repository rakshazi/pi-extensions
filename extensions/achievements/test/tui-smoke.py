#!/usr/bin/env python3
"""Drive the live Pi TUI on a pty and grep the screen: tui-smoke.py [--type TEXT]... --expect REGEX [--wait S]."""
import argparse
import fcntl
import os
import pty
import re
import select
import shutil
import signal
import struct
import sys
import tempfile
import termios
import time

EXTENSION = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "index.ts")
ANSI = re.compile(rb"\x1b[\]P_^][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--type", action="append", default=[])
    ap.add_argument("--expect", required=True)
    ap.add_argument("--wait", type=float, default=5)
    ap.add_argument("--raw-out", help="write the unstripped capture here")
    args = ap.parse_args()

    scratch = os.path.realpath(tempfile.mkdtemp(prefix="pi-smoke-"))
    pid, fd = pty.fork()
    if pid == 0:
        os.chdir(scratch)
        env = dict(os.environ, PI_OFFLINE="1", PI_SKIP_VERSION_CHECK="1")
        os.execvpe("pi", ["pi", "-ne", "-e", EXTENSION], env)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
    raw = bytearray()

    def pump(seconds: float, quiet: float | None = None, floor: float = 0) -> None:
        start = time.monotonic()
        end = start + seconds
        last = start
        while time.monotonic() < end:
            now = time.monotonic()
            if quiet is not None and now - last >= quiet and now - start >= floor:
                return
            r, _, _ = select.select([fd], [], [], 0.1)
            if not r:
                continue
            try:
                chunk = os.read(fd, 65536)
            except OSError:
                return
            if not chunk:
                return
            last = time.monotonic()
            raw.extend(chunk)
            if re.search(rb"\x1b\[0?c", chunk):
                os.write(fd, b"\x1b[?1;2c")
            if b"\x1b[6n" in chunk:
                os.write(fd, b"\x1b[1;1R")

    try:
        # Pi keeps painting startup notices after a first lull; keys typed then get lost
        pump(120, quiet=2, floor=10)
        for text in args.type:
            os.write(fd, text.encode())
            pump(0.5)
            # the first Enter can land in the slash-command autocomplete; a second on an empty editor is a no-op
            os.write(fd, b"\r")
            pump(0.5)
            os.write(fd, b"\r")
            pump(1)
        pump(args.wait)
    finally:
        for key in (b"\x03", b"\x03", b"\x04"):
            try:
                os.write(fd, key)
            except OSError:
                pass
            time.sleep(0.3)
        pump(3)
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.waitpid(pid, 0)
        shutil.rmtree(scratch, ignore_errors=True)

    if args.raw_out:
        with open(args.raw_out, "wb") as f:
            f.write(raw)
    text = ANSI.sub(b"", bytes(raw)).decode("utf-8", "replace")
    if re.search(args.expect, text):
        print(f"ok: /{args.expect}/ matched")
        return 0
    lines = [ln for ln in re.split(r"[\r\n]+", text) if ln.strip()]
    print(f"FAIL: /{args.expect}/ not found; last screen lines:")
    print("\n".join(lines[-40:]))
    return 1


if __name__ == "__main__":
    sys.exit(main())
