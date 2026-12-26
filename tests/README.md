# DeepFlow CI and PC workflow checks

[DeepFlow CI](../.github/workflows/ci.yml) runs on Windows for pushes, pull requests and manual runs. It stops at the first failed step. Check the failed step in GitHub Actions for the test name and traceback. A new run for the same event and ref cancels the older run.

## Run locally

Use Python 3.14, Node 24 and OpenSSL 3 on PATH. The HTTPS test generates a disposable loopback certificate and uses an isolated database. Run these PowerShell commands from the repository root. Skip venv creation if the project environment already exists.

```powershell
python -m venv .venv
$env:DFPY = (Resolve-Path .venv/Scripts/python.exe).Path
$env:PYTHONUTF8 = '1'
& $env:DFPY -m pip install -r backend/requirements.txt
& $env:DFPY -m unittest discover -s tests/backend -v
npm ci --prefix tests --no-audit
node tests/node_modules/playwright/cli.js install --only-shell chromium
node --test tests/frontend/*.test.cjs tests/integration/*.test.cjs
```

The lockfile pins Playwright for the tests. Set `CHROMIUM_PATH` only to override its bundled browser. The browser tests use temporary databases, synthetic data and local servers on random ports. They cover three desktop resolutions, administrator and analyst workflows, concurrent drafts and recovery.

For a quick check with Node alone, run `node --test tests/frontend/drafts.test.cjs tests/frontend/compare.test.cjs`. The separate performance benchmark is excluded from CI.
