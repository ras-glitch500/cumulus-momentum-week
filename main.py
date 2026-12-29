#!/usr/bin/env python3
"""Cumulus Momentum — sandbox entrypoint for predicted-stocks-week-01.

The grader runs this offline with no network and no secrets. Its only job is to copy the
committed bind file PREDICTED.json from /bot (the repository root) to /output/PREDICTED.json,
byte for byte. The live strategy that produced the returns runs in bot.mjs on our own machine.
"""

from __future__ import annotations

import os
from pathlib import Path
import shutil

ENTRY_VERSION = "cumulus-momentum/1.1"


def _paths() -> tuple[Path, Path]:
    """Sandbox: /bot -> /output. Local Windows runs (no /bot) fall back to the repo and ./out."""
    here = Path(__file__).resolve().parent
    raw_bot = os.environ.get("MAKEFUN_BOT_DIR")
    raw_out = os.environ.get("MAKEFUN_OUTPUT_DIR")
    linux_sandbox = os.name != "nt"
    bot_dir = Path(raw_bot) if raw_bot else (Path("/bot") if linux_sandbox else here)
    output_dir = Path(raw_out) if raw_out else (Path("/output") if linux_sandbox else here / "out")
    return bot_dir, output_dir


def main() -> int:
    bot_dir, output_dir = _paths()
    output_dir.mkdir(parents=True, exist_ok=True)
    src = bot_dir / "PREDICTED.json"
    dst = output_dir / "PREDICTED.json"
    shutil.copyfile(src, dst)
    print(f"{ENTRY_VERSION}: copied {src} -> {dst} ({dst.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
