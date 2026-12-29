"""Fresh interpreters prevent pytest collection order from hiding import cycles."""
import os
from pathlib import Path
import subprocess
import sys

import pytest


@pytest.mark.parametrize("args", [
    ["scripts/sync_editorial_feedback.py", "--help"],
    ["-c", "import sys, bilive.lifecycle.profiles; assert 'bilive.worker.runner' not in sys.modules"],
    ["-c", "from bilive.worker import Worker; from bilive.worker.runner import Worker as W; assert Worker is W"],
])
def test_independent_entry_points(args):
    root = Path(__file__).resolve().parents[1]
    subprocess.run([sys.executable, *args], cwd=root, check=True, timeout=30,
                   env={**os.environ, "PYTHONPATH": str(root / "src")})
