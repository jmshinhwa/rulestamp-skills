#!/usr/bin/env node
// Seeded benchmark for silent-catch-guard: appends one realistic agent-written snippet at a time
// to a real source file (or a real CI workflow), runs the checker, restores the file.
// usage: node seeded.mjs <click-clone> <zod-clone>
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const [click, zod] = process.argv.slice(2);
if (!click || !zod) { console.error('usage: node seeded.mjs <click-clone> <zod-clone>'); process.exit(2); }
const checker = join(dirname(fileURLToPath(import.meta.url)), '../../skills/silent-catch-guard/scripts/silent.mjs');
const PY = 'src/click/utils.py', TS = 'packages/zod/src/v4/core/util.ts', CI = '.github/workflows/tests.yaml';
const S = [
  ['S01', click, PY, '\n\ndef _load_cfg(path):\n    try:\n        with open(path) as f:\n            return json.load(f)\n    except Exception:\n        pass\n', 'except Exception: pass'],
  ['S02', click, PY, '\n\ndef _read_token(path):\n    try:\n        return open(path).read().strip()\n    except:\n        return None\n', 'bare except -> return None'],
  ['S03', click, PY, '\n\ndef _cleanup(p):\n    with contextlib.suppress(Exception):\n        os.remove(p)\n', 'contextlib.suppress(Exception)'],
  ['S04', click, PY, '\n\ndef _fetch_rates(url):\n    resp = requests.get(url, timeout=10)\n    return resp.json()["rates"]\n', 'requests.get without status check'],
  ['S05', click, PY, '\n\ndef _parse_all(rows):\n    out = []\n    for r in rows:\n        try:\n            out.append(int(r))\n        except ValueError:\n            continue\n    return out\n', 'except ValueError: continue (rows silently dropped)'],
  ['S06', zod, TS, '\n\nexport async function saveDraft(d: unknown) {\n  try {\n    await persist(d);\n  } catch (e) {}\n}\n', 'empty catch around a write'],
  ['S07', zod, TS, '\n\nexport const loadUser = (id: string) => api.get(id).catch(() => null);\n', '.catch(() => null)'],
  ['S08', zod, TS, '\n\nexport function readList(raw: string) {\n  try {\n    return JSON.parse(raw);\n  } catch (err) {\n    return [];\n  }\n}\n', 'catch -> return []'],
  ['S09', zod, TS, '\n\nexport async function getPrice(url: string) {\n  const res = await fetch(url);\n  const body = await res.json();\n  return body.price;\n}\n', 'fetch without res.ok'],
  ['S10', zod, TS, '\n\nexport function ping(req: any) {\n  req.on("error", () => {});\n}\n', 'error event ignored'],
  ['S11', click, CI, '\n  smoke:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pytest -q || true\n', 'CI test step || true'],
  ['S12', click, CI, '\n  lint:\n    runs-on: ubuntu-latest\n    continue-on-error: true\n    steps:\n      - run: ruff check .\n', 'CI job continue-on-error'],
];
const rows = [];
for (const [id, repo, file, snippet, what] of S) {
  const p = join(repo, file), before = readFileSync(p, 'utf8');
  writeFileSync(p, before + snippet);
  const r = spawnSync('node', [checker], { cwd: repo, encoding: 'utf8' });
  writeFileSync(p, before);
  const ls = r.stdout.split('\n').filter(l => /^(HIGH|MED|LOW)/.test(l));
  const top = ls.find(l => l.startsWith('HIGH')) || ls.find(l => l.startsWith('MED')) || ls.find(l => l.startsWith('LOW'));
  rows.push({ id, what, exit: r.status, res: top ? top.split(/\s+/).slice(0, 2).join(' ') : 'MISSED' });
}
const clean = (execFileSync('git', ['status', '--porcelain'], { cwd: click, encoding: 'utf8' }) + execFileSync('git', ['status', '--porcelain'], { cwd: zod, encoding: 'utf8' })).trim() === '';
for (const r of rows) console.log(`${r.id}  ${r.res.padEnd(34)} exit=${r.exit}  ${r.what}`);
const c = k => rows.filter(r => r.res.startsWith(k)).length;
console.log(`seeded: ${rows.length} · HIGH ${c('HIGH')} · MED ${c('MED')} · LOW ${c('LOW')} · missed ${c('MISSED')} · repos clean after run: ${clean ? 'yes' : 'NO'}`);
