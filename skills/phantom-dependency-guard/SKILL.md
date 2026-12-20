---
name: phantom-dependency-guard
description: Checks every npm/PyPI dependency a change adds before anyone installs it — made-up names that don't exist (slopsquatting), look-alikes of famous packages, packages pulled as malware, brand-new or barely used packages, install scripts. Use before `npm install x` / `pip install x`, and whenever package.json, requirements*.txt or pyproject.toml changes.
license: MIT
metadata:
  author: Rulestamp
  version: "1.0.0"
---

# Phantom Dependency Guard

Coding agents name packages from memory. Sometimes the name doesn't exist. Sometimes it exists because someone registered the name an AI tends to invent, or a one-letter typo of a famous package, and put code in its install script. This skill checks each **new** dependency against the live registry before it reaches `node_modules` or your venv.

## When to use
- Before you run `npm install <x>`, `pnpm add`, `yarn add`, `pip install <x>`, `uv add`, `poetry add`.
- When your diff changes `package.json`, `requirements*.txt` / `.in`, or `pyproject.toml`.
- When a snippet you found (or wrote) imports a package nobody on the team has used.

## Steps
1. Before installing, check the names: `node <this-skill-dir>/scripts/deps.mjs --names npm:<name> pypi:<name>`
2. After editing a manifest: `node <this-skill-dir>/scripts/deps.mjs` (new deps vs HEAD) · `--base origin/main` for a branch · `--all` for every dep.
3. For each HIGH: do not install. Find the real package name in the library's official docs, or drop the dependency.
4. For each MED: open the package page and its source repo. Brand-new, few downloads, or an install script is not proof of harm — but you must look before you trust it. Write one line in your summary: what you checked.
5. Run again until there is no HIGH. `--offline` checks names only (no network).

## What the script checks
| id | meaning | severity |
|---|---|---|
| P1-not-found | the name does not exist on npm/PyPI → made up or mistyped; anyone can register it later | HIGH |
| P1-pulled-malware | npm replaced the package with a `0.0.1-security` placeholder | HIGH |
| P2-lookalike | 1–2 letters from a famous name, or famous name + `-js`/`py-`/`-sdk`…, or a famous unscoped name under a new scope — **and** it is missing, brand new or barely used | HIGH |
| P3-brand-new | first published < 30 days ago | MED |
| P3-little-used | < 1,000 npm downloads last week | MED |
| P4-install-script | npm `preinstall` / `install` / `postinstall` runs code on your machine | MED |
| P1-not-found-catalog | not found, but the version is a pnpm `catalog:` alias — check the catalog | MED |
| P2-lookalike-established | looks like a famous name but is an established package of its own | LOW |
| P5 / P6 | deprecated or yanked · no source link on PyPI | LOW |
Exit `0` no HIGH · `1` HIGH · `2` usage. `--json` gives full registry facts (age, versions, weekly downloads).
Reads only public registry endpoints (registry.npmjs.org, api.npmjs.org, pypi.org). Sends nothing but package names. `setup.py`/`setup.cfg` are not parsed — use `--names`.

## Judge each finding
- An internal package (private registry, `workspace:`) will look "not found" on the public registry — that is expected; make sure the public name is **reserved** or your install can't fall back to the public registry (dependency confusion).
- Native packages (esbuild, sqlite3, sharp) legitimately use install scripts. P4 on a famous native package is fine; P4 on a two-week-old package is not.
- A real import name is often not the package name (`import yaml` → `pyyaml`, `import bs4` → `beautifulsoup4`, `import dateutil` → `python-dateutil`). `yaml` and `dateutil` do not exist on PyPI: P1 here means "use the real package name".

## Don't
- Don't install first and check later — install scripts run at install time.
- Don't silence a HIGH by pinning a version. A made-up name is a made-up name at every version.

## Measured (bench/phantom-dependency-guard/RESULTS.md, 2026-12-20)
- 100 npm + 100 PyPI packages from GitHub's latest malware advisories (published up to 2026-12-20): **flagged 99/99 npm** (37 HIGH, rest MED: brand-new or install script) and **99/100 PyPI** (96 HIGH: already removed). Honest split: name look-alike alone caught only 2 npm / 0 PyPI; the age check (< 30 days) did most of the work while the packages were live.
- Full dependency lists of 6 popular projects (excalidraw, cal.com web, n8n cli, fastapi template, langchain, open-webui — 515 dependencies): **0 HIGH**; 5 MED (4 true install scripts in native packages, 1 pnpm catalog alias), 22 LOW.
