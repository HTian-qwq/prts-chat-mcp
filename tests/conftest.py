import os
import shutil
import subprocess

import pytest


@pytest.fixture
def node():
    command = os.getenv("PRTS_NODE", shutil.which("node") or "")
    if not command:
        pytest.skip("Node.js >=22.19 is required for local-engine integration tests")
    version = subprocess.check_output([command, "--version"], text=True).strip().lstrip("v")
    if tuple(map(int, version.split(".")[:2])) < (22, 19):
        pytest.skip("Node.js >=22.19 is required for local-engine integration tests")
    return command


