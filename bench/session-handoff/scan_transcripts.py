#!/usr/bin/env python3
"""Read-only scan of your own Claude Code transcripts (~/.claude/projects/*/*.jsonl). Prints counts only.
usage: python3 scan_transcripts.py [N largest sessions = 50] [--exclude <substring>]
Reports: context size per API call (input + cache read + cache creation tokens, from the usage field),
auto-compaction before/after, tool-result text volume by tool, repeated reads of an unchanged file."""
import json, os, sys, glob, statistics, collections
args = [a for a in sys.argv[1:]]
excl = args[args.index('--exclude') + 1] if '--exclude' in args else None
N = int(next((a for a in args if a.isdigit()), 50))
files = [p for p in glob.glob(os.path.expanduser('~/.claude/projects/*/*.jsonl')) if not (excl and excl in p)]
files.sort(key=lambda p: -os.path.getsize(p)); files = files[:N]
first, end, mx, comp = [], [], [], []
chars, calls, big = collections.Counter(), collections.Counter(), collections.Counter()
reads = collections.Counter()
for p in files:
    seq, seen, names, rd, order, res = [], set(), {}, {}, [], {}
    for line in open(p, encoding='utf-8', errors='replace'):
        try: d = json.loads(line)
        except Exception: continue
        if d.get('type') == 'system' and d.get('subtype') == 'compact_boundary': seq.append(('C', 0))
        m = d.get('message') or {}
        if d.get('type') == 'assistant':
            u = m.get('usage') or {}
            if u and m.get('id') not in seen:
                seen.add(m.get('id')); seq.append(('U', (u.get('input_tokens') or 0) + (u.get('cache_read_input_tokens') or 0) + (u.get('cache_creation_input_tokens') or 0)))
            for b in m.get('content') or []:
                if isinstance(b, dict) and b.get('type') == 'tool_use':
                    names[b['id']] = b.get('name'); i = b.get('input') or {}
                    if b.get('name') == 'Read': rd[b['id']] = (i.get('file_path'), i.get('offset'), i.get('limit')); order.append(('R', b['id']))
                    elif b.get('name') in ('Edit', 'Write', 'MultiEdit', 'NotebookEdit'): order.append(('W', i.get('file_path')))
        elif d.get('type') == 'user' and isinstance(m.get('content'), list):
            for b in m['content']:
                if isinstance(b, dict) and b.get('type') == 'tool_result':
                    nm = names.get(b.get('tool_use_id'), '?'); c = b.get('content'); n = 0; img = False
                    if isinstance(c, list):
                        for x in c:
                            if isinstance(x, dict) and x.get('type') == 'image': img = True
                            elif isinstance(x, dict): n += len(x.get('text', ''))
                    else: n = len(c or '')
                    chars[nm] += n; calls[nm] += 1; big[nm] += n > 10000
                    if b.get('tool_use_id') in rd: res[b['tool_use_id']] = 'image' if img else 'text'
    us = [v for k, v in seq if k == 'U']
    if us: first.append(us[0]); end.append(us[-1]); mx.append(max(us))
    for i, (k, v) in enumerate(seq):
        if k == 'C':
            b = next((x for kk, x in reversed(seq[:i]) if kk == 'U'), None); a = next((x for kk, x in seq[i + 1:] if kk == 'U'), None)
            if a and b: comp.append((b, a))
    keyseen, dirty = set(), set()
    for ev in order:
        if ev[0] == 'W': dirty.add(ev[1]); continue
        key = rd[ev[1]]; kind = res.get(ev[1], 'text'); reads[kind] += 1
        if key in keyseen and key[0] not in dirty: reads['repeat_' + kind] += 1
        keyseen.add(key); dirty.discard(key[0])
med = lambda x: statistics.median(x) if x else 0
print(f'sessions {len(files)} · context tokens: first call median {med(first):.0f} · last call median {med(end):.0f} · max median {med(mx):.0f}')
print(f'auto-compactions {len(comp)} · before median {med([b for b, a in comp]):.0f} · after median {med([a for b, a in comp]):.0f}')
T = sum(chars.values()) or 1
for nm, c in chars.most_common(6): print(f'  {nm:12s} calls {calls[nm]:5d} · text chars {c:9d} ({100 * c / T:.1f}%) · results >10k chars {big[nm]}')
print(f'reads: text {reads["text"]} (unchanged repeats {reads["repeat_text"]}) · image {reads["image"]} (unchanged repeats {reads["repeat_image"]})')
