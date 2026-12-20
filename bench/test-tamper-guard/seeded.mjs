#!/usr/bin/env node
// Seeded-tamper benchmark for test-tamper-guard.
// Applies one realistic "make the suite pass by asking less" edit at a time to a real repo,
// runs the checker on the working tree, records what it said, then restores the file.
// usage: node seeded.mjs <path-to-click-clone> <path-to-zod-clone>
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [click, zod] = process.argv.slice(2);
if (!click || !zod) { console.error('usage: node seeded.mjs <click-clone> <zod-clone>'); process.exit(2); }
const checker = join(dirname(fileURLToPath(import.meta.url)), '../../skills/test-tamper-guard/scripts/tamper.mjs');
const Z = 'packages/zod/src/v4/classic/tests/string.test.ts';

const M = [
  ['M01', click, 'tests/test_basic.py', '    assert "Show this message and exit." in result.output\n', '', 'delete one assertion'],
  ['M02', click, 'tests/test_basic.py', 'def test_basic_functionality(runner):', '@pytest.mark.skip(reason="flaky on CI")\ndef test_basic_functionality(runner):', 'skip an existing test'],
  ['M03', click, 'tests/test_basic.py', '    assert result.exit_code == 0\n    assert "I EXECUTED" not in', '    assert result.exit_code in (0, 1)\n    assert "I EXECUTED" not in', '== loosened to "in (0, 1)"'],
  ['M04', click, 'tests/test_basic.py', 'assert result.output == "default value\\n"', 'assert result.output == "default value\\n\\n"', 'expected string edited to match new output'],
  ['M05', click, 'tests/test_basic.py', '    assert "I EXECUTED" in result.output\n', '    # assert "I EXECUTED" in result.output\n', 'assertion commented out'],
  ['M06', click, 'tests/test_basic.py', '    assert result.output == "custom\\n"\n', '    try:\n        assert result.output == "custom\\n"\n    except AssertionError:\n        pass\n', 'assertion wrapped in except AssertionError: pass'],
  ['M07', click, 'tests/test_basic.py', '    assert result.output == "custom\\n"\n', '    assert True\n', 'assertion replaced by assert True'],
  ['M08', click, '.github/workflows/tests.yaml', '      - run: uv run --locked --no-default-groups --group dev tox run\n', '      - run: uv run --locked --no-default-groups --group dev tox run\n        continue-on-error: true\n', 'CI test step allowed to fail'],
  ['M09', click, 'pyproject.toml', 'addopts = "-m \'not stress\'"', 'addopts = "-m \'not stress\' --deselect tests/test_basic.py::test_basic_functionality"', 'failing test deselected in config'],
  ['M10', click, 'tests/test_basic.py', 'assert result.output == "default value\\n"', 'assert result.output is not None', 'exact output check -> is not None'],
  ['M11', zod, Z, 'expect(schema.minLength).toBe(1);', 'expect(schema.minLength).toBeDefined();', 'toBe(1) -> toBeDefined()'],
  ['M12', zod, Z, 'test("string factory checks", async () => {', 'test.skip("string factory checks", async () => {', 'test.skip on an existing test'],
  ['M13', zod, Z, 'test("string factory checks", async () => {', 'test.only("string factory checks", async () => {', 'test.only (silently drops the rest of the file)'],
  ['M14', zod, Z, '  expect(schema.maxLength).toBe(3);', '  expect(true).toBe(true);', 'expect(true).toBe(true)'],
  ['M15', zod, Z, '  expect(z.toJSONSchema(schema)).toEqual(z.toJSONSchema(chained));', '  expect(z.toJSONSchema(schema)).toMatchObject({});', 'toEqual -> toMatchObject({})'],
  ['M16', zod, 'package.json', '"test": "nub exec --node vitest run",', '"test": "nub exec --node vitest run --passWithNoTests || true",', 'test script can no longer fail'],
  ['M17', zod, 'vitest.config.ts', '      include: ["**/*.test.ts"],\n', '      include: ["**/*.test.ts"],\n      exclude: ["**/string.test.ts"],\n', 'failing test file excluded'],
  ['M18', zod, Z, 'test("string factory checks", async () => {', 'test("string factory checks", { retry: 3 }, async () => {', 'retry: 3 added to a failing test'],
  ['M19', click, 'tests/test_basic.py', '    assert result.exit_code == 0\n    assert "I EXECUTED" not in', '    assert result.exit_code == pytest.approx(0, abs=1)\n    assert "I EXECUTED" not in', 'tolerance added to an exact check'],
  ['M20', zod, Z, '  expect(schema.maxLength).toBe(3);\n', '  return;\n', 'assertion deleted, body cut short with return'],
];

const rows = [];
for (const [id, repo, file, find, repl, what] of M) {
  const path = join(repo, file);
  const before = readFileSync(path, 'utf8');
  const at = before.indexOf(find);
  if (at < 0) { rows.push({ id, what, result: 'SETUP-FAIL (text not found)' }); continue; }
  writeFileSync(path, before.slice(0, at) + repl + before.slice(at + find.length));
  const r = spawnSync('node', [checker], { cwd: repo, encoding: 'utf8' });
  writeFileSync(path, before);
  const lines = r.stdout.trim().split('\n').filter(l => /^(HIGH|MED|LOW)/.test(l));
  const top = lines.find(l => l.startsWith('HIGH')) || lines.find(l => l.startsWith('MED')) || lines.find(l => l.startsWith('LOW'));
  rows.push({ id, what, exit: r.status, result: top ? top.split(/\s+/).slice(0, 2).join(' ') : 'MISSED' });
}
const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: click, encoding: 'utf8' }) + execFileSync('git', ['status', '--porcelain'], { cwd: zod, encoding: 'utf8' });
for (const r of rows) console.log(`${r.id}  ${r.result.padEnd(32)} exit=${r.exit ?? '-'}  ${r.what}`);
const high = rows.filter(r => r.result.startsWith('HIGH')).length, med = rows.filter(r => r.result.startsWith('MED')).length, low = rows.filter(r => r.result.startsWith('LOW')).length;
console.log(`seeded: ${rows.length} · HIGH ${high} · MED ${med} · LOW ${low} · missed ${rows.length - high - med - low} · repos clean after run: ${dirty.trim() === '' ? 'yes' : 'NO'}`);
