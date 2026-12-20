# phantom-dependency-guard — measured 2026-12-20

Script: `skills/phantom-dependency-guard/scripts/deps.mjs` v1.0.0 · Node 20.19 · live npm/PyPI registries at ~20:50–21:10 UTC.

## 1. Real malicious packages (would it stop the install?)
Source: GitHub Advisory Database, `GET /advisories?type=malware&ecosystem={npm,pip}&per_page=100` — the 100 newest per ecosystem (published up to 2026-12-20). Names checked with `--names`.

| | npm (99 unique names) | PyPI (100) |
|---|---|---|
| any HIGH | 37 | 96 |
| HIGH or MED | **99** | **99** |
| P1-not-found (already removed) | 9 | 96 |
| P1-pulled-malware (npm `0.0.1-security` placeholder) | 28 | – |
| P3-brand-new (< 30 days) | 57 | 3 |
| P4-install-script | 11 | – |
| P3-little-used | 4 | – |
| P2-lookalike (name only) | 2 | 0 |
| unflagged | 0 | 1 (`zotero-mcp-server`: live, older than 30 days, nothing unusual on PyPI) |

Honest reading:
- Most HIGHs exist because the registry already removed the package. That still blocks an agent that "remembers" the name — but it says nothing about catching it while live.
- While live, the useful signal is **age**: 57 of 99 npm malware packages were < 30 days old at check time. Name similarity alone caught only 2 (`@dexwilt/node-fetch`, `@tsjunk/chalk`-style scope copies).
- `--offline` (names only): npm 2 HIGH / 99, PyPI 0 / 100. Do not rely on offline mode for malware.

Prototype issues found and fixed during this bench: npm placeholders (`0.0.1-security`) were not recognised (15 unflagged); the downloads API rate-limited parallel calls and the age check was skipped when it failed.

## 2. Real projects (does it cry wolf?)
`--all` on each manifest (HEAD on 2026-12-20):
| project (manifest) | deps | HIGH | MED | LOW |
|---|---|---|---|---|
| excalidraw/excalidraw@9743fa54 (excalidraw-app/package.json) | 19 | 0 | 0 | 0 |
| calcom/cal.com@ae027bb7 (apps/web/package.json) | 145 | 0 | 0 | 12 |
| n8n-io/n8n@0caa2266 (packages/cli/package.json) | 185 | 0 | 5 | 6 |
| fastapi/full-stack-fastapi-template@19245037 (backend/pyproject.toml) | 5 | 0 | 0 | 0 |
| langchain-ai/langchain@e05f625e (libs/langchain/pyproject.toml) | 59 | 0 | 0 | 2 |
| open-webui/open-webui@8f8ff29b (backend/requirements.txt) | 102 | 0 | 0 | 2 |
| **total** | **515** | **0** | **5** | **22** |
MED judged: 4 true (`esbuild` postinstall, `sqlite3`/`isolated-vm`/`@parcel/watcher` install builds — expected for native packages), 1 `@typescript/native` declared as `catalog:typescript-tooling` (the real name lives in pnpm-workspace.yaml, which this bench did not fetch).
(streamlit's `setup.py` is not parsed — documented.)

Prototype → v1.0 on this set: the first version raised 35 HIGH (scoped packages like `@types/express`, `@upstash/redis`, `@stripe/stripe-js` read as look-alikes; ruff rule codes in pyproject read as packages; rate-limited download counts read as 0). Fixed: look-alike only HIGH when the package is also missing/new/little used; pyproject parsed only inside dependency arrays; retries with backoff; npm aliases (`npm:`) resolved.

## 3. Smoke test
`--names npm:expresss npm:reactdom pypi:reqeusts pypi:yaml pypi:dateutil pypi:huggingface-cli` → look-alikes and not-found as expected; `pypi:huggingface-cli` (the name LLMs famously invent) → not found on PyPI today.
