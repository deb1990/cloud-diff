# Visual Regression Library — Implementation Plan

## Context

A reusable Node.js library (`visual-reg`) for visual regression testing using Playwright.
It captures page screenshots inside existing Playwright tests, compares them against baselines stored in Azure Blob Storage, and generates an interactive diff report. In CI (GitHub Actions), the report is hosted on Azure and includes an Approve button backed by a GitHub App — approval posts a PR comment and marks the GitHub Check green.

---

## Architecture Overview

### Three Deliverables

1. **`visual-reg` (npm library + CLI)** — the main package users install in their projects
2. **`visual-reg-github-app`** — a small server (deployable as Azure Function / Docker container) that handles the Approve button webhook
3. **GitHub Actions workflow templates** — reusable workflow examples for CI

---

## Package Structure

```
visual-reg/
├── packages/
│   ├── core/                        # npm library
│   │   ├── src/
│   │   │   ├── index.ts             # exports: snapshot(), compareAll(), generateReport()
│   │   │   ├── snapshot.ts          # snapshot() implementation
│   │   │   ├── compare.ts           # pixelmatch-based comparison
│   │   │   ├── azure.ts             # Azure Blob Storage upload/download
│   │   │   ├── report/
│   │   │   │   ├── generate.ts      # HTML report generator
│   │   │   │   └── template.html    # slider UI template
│   │   │   ├── config.ts            # config file loader
│   │   │   └── cli.ts               # CLI entry point
│   │   └── package.json
│   └── github-app/                  # Approve webhook server
│       ├── src/
│       │   ├── index.ts             # Express/Fastify app
│       │   └── handlers/
│       │       └── approve.ts       # /approve POST handler
│       └── package.json
├── visual-reg.config.ts             # (in user's project, not this repo)
└── pnpm-workspace.yaml
```

---

## Core Library API

### `snapshot(page, name, options?)`
Called inside existing Playwright tests.

```ts
import { snapshot } from 'visual-reg';

test('homepage', async ({ page }) => {
  await page.goto('/');
  await snapshot(page, 'homepage');
});
```

**Behavior:**
- Takes a full-page PNG screenshot via Playwright
- Saves to `{snapshotDir}/current/{name}.png`
- Collects metadata (test name, timestamp, viewport) into `{snapshotDir}/manifest.json`
- If no baseline exists in Azure → **test continues but is flagged as "new"** (fail happens at compare step)

### `compareAll(options?)`
Called after Playwright run completes (in a global teardown or CI step).

```ts
import { compareAll } from 'visual-reg';
await compareAll();
```

**Behavior:**
1. Downloads baselines from Azure Blob Storage into `{snapshotDir}/baseline/`
2. Compares each `current/` image against its baseline using `pixelmatch`
3. Generates diff images into `{snapshotDir}/diff/`
4. Generates the HTML report at `{snapshotDir}/report/index.html`
5. Returns a result object with pass/fail counts
6. **Exits with non-zero code** if any diff exceeds threshold OR any snapshot has no baseline

### CLI Commands

```bash
# Compare and generate report (main CI step)
npx visual-reg compare

# Push current screenshots to Azure as new baselines
# Called from CI on merge to main
npx visual-reg update-baseline [--names name1,name2]

# Upload the generated report to Azure Blob Storage
npx visual-reg upload-report --url-output ./report-url.txt
```

---

## Configuration

### `visual-reg.config.ts` (in user's project root)

```ts
import { defineConfig } from 'visual-reg';

export default defineConfig({
  snapshotDir: '.visual-reg',          // configurable, defaults to .visual-reg/
  threshold: 0.1,                      // pixel diff threshold (0–1)
  azureContainer: 'myorg-myrepo',      // sanitized: lowercase, hyphens only
  githubApp: {
    approveEndpoint: 'https://my-github-app.azurewebsites.net/approve',
  },
});
```

**Azure container naming:**
Azure container names are restricted to lowercase letters, numbers, and hyphens (3–63 chars).
The library auto-sanitizes `orgname_reponame` → `orgname-reponame` and truncates if over 63 chars.
Alternatively users can set `azureContainer` explicitly in config.

**Environment variables:**
```
AZURE_STORAGE_CONNECTION_STRING   # required for Azure access
GITHUB_TOKEN                      # used by CLI for report upload PR comment
GITHUB_SHA / GITHUB_REF_NAME      # injected by GitHub Actions automatically
```

---

## Azure Blob Storage Layout

```
Container: orgname-reponame
  baselines/
    homepage.png
    dashboard.png
    login-form.png
  reports/
    {git-sha}/
      index.html
      current/
        homepage.png
      diff/
        homepage.png
```

The report container can have public read access (or use SAS URL) so it's viewable in a browser.

---

## HTML Report (Diff Viewer)

- Single `index.html` — self-contained, no server needed
- Built with `img-comparison-slider` web component (handles slider overlay)
- Layout per snapshot:
  - **Left:** baseline image (empty placeholder if no baseline)
  - **Right:** current screenshot
  - **Slider:** draggable vertical divider
  - **Below:** pixel diff heatmap + diff % stat
- Sidebar: list of all snapshots, filterable by status (new / changed / passed)
- In CI mode: **Approve button** visible — calls GitHub App endpoint on click

### Approve Button Data (embedded in report at CI time)

```html
<script>
  window.VISUAL_REG_CI = {
    checkRunId: "12345678",
    repoOwner: "myorg",
    repoName: "myrepo",
    sha: "abc123",
    approveEndpoint: "https://my-github-app.azurewebsites.net/approve",
  };
</script>
```

---

## CI Flow (GitHub Actions)

### PR workflow (`visual-reg.yml`)

```yaml
- name: Run Playwright tests        # captures screenshots
- name: Compare against baselines   # npx visual-reg compare
- name: Upload report to Azure      # npx visual-reg upload-report
- name: Post report URL to PR       # gh pr comment with report URL
- name: Create GitHub Check (pending/fail)   # via GitHub API
```

### Merge to main workflow (`update-baselines.yml`)

```yaml
- name: Run Playwright tests
- name: Update Azure baselines      # npx visual-reg update-baseline
```

---

## GitHub App (Approve Flow)

### Deployment
Small Express/Fastify server, deployable as Azure Function or Docker container.

### POST `/approve`

**Request (from browser — the report page):**
```json
{
  "checkRunId": "12345678",
  "repoOwner": "myorg",
  "repoName": "myrepo",
  "sha": "abc123",
  "secret": "<short-lived HMAC token embedded in report at CI time>"
}
```

**Actions:**
1. Verify HMAC secret (signed with `APPROVE_SECRET` env var, includes checkRunId + sha)
2. Call GitHub API → update check run to `success`
3. Get requester's GitHub identity (from token or via OAuth callback)
4. Post PR comment: `✅ Visual regression approved by @username`
5. Return `200 OK`

**Security:** The HMAC token is generated at CI time (short TTL, e.g. 24h) and embedded in the report. The GitHub App never exposes its token to the browser.

---

## Key Dependencies

| Package | Purpose |
|---|---|
| `playwright` | peer dep — screenshot capture |
| `@azure/storage-blob` | Azure Blob Storage upload/download |
| `pixelmatch` | pixel-level image comparison |
| `sharp` | image processing / diff image generation |
| `img-comparison-slider` | slider UI web component |
| `commander` | CLI argument parsing |
| `cosmiconfig` | config file loading (visual-reg.config.ts/js/json) |
| `express` | GitHub App server |
| `@octokit/rest` | GitHub API calls (check runs, PR comments) |

---

## Verification Plan

1. **Unit tests** (Vitest): `compare.ts` with known pixel pairs, `azure.ts` with mocked SDK, config loader
2. **Integration test**: Run snapshot() in a real Playwright test against a local HTML fixture → verify PNG written to disk
3. **Azure test**: Run `compareAll()` against a real Azure dev container → verify download + diff + report generation
4. **Report test**: Open generated `index.html` in browser → verify slider works, Approve button visible in CI mode
5. **GitHub App test**: POST to local GitHub App dev server with a test payload → verify check run updated and PR comment posted
6. **End-to-end**: Full CI workflow on a test repo → PR → report URL in PR comment → Approve → check goes green + comment appears
