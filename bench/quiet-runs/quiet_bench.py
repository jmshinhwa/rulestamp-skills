#!/usr/bin/env python3
"""quiet-runs bench: same test suite, 4 output modes, pass + one deliberately broken test. Counts tokens with count_tokens."""
import subprocess, sys, os, json, re
import urllib.request
# usage: Q=<folder with the 4 clones + venv> ANTHROPIC_API_KEY=... python3 quiet_bench.py [repo ...]
def count(text):  # free count_tokens endpoint; key from env, never printed
    body = json.dumps({"model": "claude-opus-5-5", "messages": [{"role": "user", "content": text}]}).encode()
    req = urllib.request.Request('https://api.anthropic.com/v1/messages/count_tokens', data=body, headers={
        'x-api-key': os.environ['ANTHROPIC_API_KEY'], 'anthropic-version': '2023-06-01', 'content-type': 'application/json'})
    return json.load(urllib.request.urlopen(req, timeout=60))['input_tokens']
Q = os.environ.get('Q', '.')
HERE = os.path.dirname(os.path.abspath(__file__))
RUN = 'node ' + os.path.join(HERE, '..', '..', 'skills', 'quiet-runs', 'scripts', 'run.mjs') + ' --'
PY = Q + '/venv/bin/pytest -p no:cacheprovider'
OUT = os.path.join(Q, 'quiet_out'); os.makedirs(OUT, exist_ok=True)
repos = {
 'pallets_click': dict(default=f'{PY}', quiet=f'{PY} -q --no-header -rfE --tb=short',
     brk=('tests/test_basic.py', 'assert "Hello World!" in result.output', 'assert "Hello Wrld!" in result.output'),
     needles=['test_basic_functionality', 'Hello Wrld!', 'test_basic.py']),
 'pallets_flask': dict(default=f'{PY}', quiet=f'{PY} -q --no-header -rfE --tb=short',
     brk=('tests/test_basic.py', '    assert rv.data == b""\n\n\ndef test_options_on_multiple_rules', '    assert rv.data == b"X"\n\n\ndef test_options_on_multiple_rules'),
     needles=['test_options_work', "b'X'", 'test_basic.py']),
 'expressjs_express': dict(default='npm test', quiet='npx mocha --require test/support/env --reporter dot --check-leaks test/ test/acceptance/',
     brk=('test/res.status.js', "        .expect(200, done);\n    });\n\n    describe('accept valid ranges'", "        .expect(201, done);\n    });\n\n    describe('accept valid ranges'"),
     needles=['should set the status code when valid', 'expected 201', 'res.status.js']),
 'unjs_ufo': dict(default='npx vitest run', quiet='npx vitest run --reporter=dot --silent',
     brk=('test/join.test.ts', '{ input: ["a", "b"], out: "a/b" }', '{ input: ["a", "b"], out: "a/bX" }'),
     needles=['joinURL', 'a/bX', 'join.test.ts']),
}
rows = []
only = sys.argv[1:] or list(repos)
for repo in only:
    cfg = repos[repo]; cwd = os.path.join(Q, repo)
    f, old, new = cfg['brk']; fp = os.path.join(cwd, f); orig = open(fp).read()
    assert old in orig, (repo, 'break anchor missing')
    for state in ('pass', 'fail'):
        if state == 'fail': open(fp, 'w').write(orig.replace(old, new, 1))
        try:
            for mode, cmd in (('default', cfg['default']), ('quiet-flags', cfg['quiet']), ('run.mjs', f"{RUN} {cfg['default']}"), ('run.mjs+quiet', f"{RUN} {cfg['quiet']}")):
                p = subprocess.run(cmd, shell=True, cwd=cwd, capture_output=True, text=True, env=dict(os.environ, NO_COLOR='1', FORCE_COLOR='0', CI='1'))
                out = p.stdout + p.stderr
                out = re.sub(r'\x1b\[[0-9;?]*[A-Za-z]', '', out)
                open(f'{OUT}/{repo}_{state}_{mode}.txt', 'w').write(out)
                tok = count(out) if out.strip() else 0
                found = [n for n in cfg['needles'] if n in out] if state == 'fail' else []
                rows.append(dict(repo=repo, state=state, mode=mode, rc=p.returncode, chars=len(out), lines=out.count('\n'), tokens=tok, needles_found=len(found), needles=len(cfg['needles'])))
                print(rows[-1], flush=True)
        finally:
            open(fp, 'w').write(orig)
prev = []
pj = os.path.join(Q, 'quiet_rows.json')
if os.path.exists(pj) and sys.argv[1:]: prev = [r for r in json.load(open(pj)) if r['repo'] not in only]
json.dump(prev + rows, open(pj, 'w'), indent=1)
