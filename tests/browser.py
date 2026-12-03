"""Start only a loopback HTTP server on a kernel-selected port for Chromium."""
from pathlib import Path
import os, subprocess, sys
root = Path(__file__).resolve().parents[1]
with subprocess.Popen(['node','src/server.ts'],cwd=root,env={**os.environ,'PORT':'0'},stdout=subprocess.PIPE,text=True) as server:
    try:
        url=server.stdout.readline().strip()
        assert url.startswith('http://127.0.0.1:')
        subprocess.run([sys.executable,str(root/'tests/shell.py'),url],check=True)
    finally:
        server.terminate()
