# PC workflow checks

Run from the repository root with Node 24. The draft unit tests only use built-in modules.

```powershell
node --test tests/drafts.test.cjs
```

The browser test uses Playwright 1.60.0 with Chromium and the Python environment described in src/dailyImporter/README.md. To keep test tools separate from the application, install them in a user-local directory.

```powershell
$tools = Join-Path $env:LOCALAPPDATA 'DeepFlow-QA'
npm install --prefix $tools playwright@1.60.0
$env:NODE_PATH = Join-Path $tools 'node_modules'
node "$env:NODE_PATH/playwright/cli.js" install chromium
$env:DFPY = (Resolve-Path src/dailyImporter/.venv/Scripts/python.exe).Path
node --test tests/workflow.test.cjs
```

Set CHROMIUM_PATH to use an existing Chromium executable. The workflow creates a temporary database, runs a local server on a random port, uses two isolated accounts, and removes its own temporary directory at the end.
