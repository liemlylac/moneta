#!/usr/bin/env python3
"""Print what an executor needs to start a ticket, in one call.

brief.py tasks/<ID>-*.md            ticket, map of its spec sections, digest of its dependencies
brief.py tasks/<ID>-*.md --spec N,M print the spec sections numbered N and M in the map
"""
import pathlib, re, subprocess, sys

ROOT = pathlib.Path(subprocess.check_output(['git', 'rev-parse', '--show-toplevel'], text=True).strip())
BOILERPLATE = re.compile(r'^(phase|title|size|tier|human_review|roadmap|claimed_by|branch|attempts):')
STOP = re.compile(r'^(the|and|a|of|in|on)$')
KEEP_LOG_LINES = 14


def split_ticket(path):
    head, body = path.read_text().split('\n---\n', 1)
    return head.removeprefix('---\n'), body


def items(head, key):
    match = re.search(rf'^{key}:[ ]*(.*(?:\n  - .*)*)', head, re.M)
    if not match: return []
    return [v.strip() for v in re.split(r'\n  - |[\[\],\n]', match[1]) if v.strip()]


def sections(body):
    parts = re.split(r'^## (.+)$', body, flags=re.M)
    return dict(zip(parts[1::2], (p.strip() for p in parts[2::2])))


def headings(doc):
    lines, fenced, found = doc.read_text().splitlines(), False, []
    for number, line in enumerate(lines, 1):
        if line.startswith('```'): fenced = not fenced
        match = None if fenced else re.match(r'(#{1,6}) (.+)', line)
        if match: found.append((len(match[1]), match[2].strip(), number))
    spans = []
    for i, (level, title, start) in enumerate(found):
        end = next((n - 1 for l, _, n in found[i + 1:] if l <= level), len(lines))
        spans.append((title, start, end))
    return lines, spans


def words(text):
    return [w for w in re.findall(r"[a-z0-9_′']+", text.lower()) if not STOP.match(w)]


def spec_sections(context):
    found, missing = [], []
    for line in re.sub(r'\n +', ' ', context).splitlines():
        for doc, rest in re.findall(r'`((?:docs/[\w-]+|ROADMAP)\.md)`([^`]*(?:`(?!docs/|ROADMAP)[^`]*`[^`]*)*)', line):
            path = ROOT / doc
            if '§' not in rest or not path.exists(): continue
            _, spans = headings(path)
            named = re.sub(r'\([^)]*\)', '', rest.split('§', 1)[1])
            for name in re.split(r'§|,|;|\band\b', named):
                want = words(name)
                if not want: continue
                exact = [s for s in spans if words(s[0]) == want]
                hits = exact or [s for s in spans if words(s[0])[:len(want)] == want] or [s for s in spans if set(want) <= set(words(s[0]))]
                if hits: found.append((doc, *hits[0]))
                else: missing.append(f'{doc} § {name.strip()}')
    return list(dict.fromkeys(found)), missing


def exports(path):
    text = path.read_text()
    return re.findall(r'^export (?:async )?(?:const|function|class|type|interface) \w+[^=\n{]*', text, re.M)


def dependency(ticket_id):
    path = next(iter(sorted((ROOT / 'tasks').glob(f'{ticket_id}-*.md'))), None)
    if path is None: return print(f'\n### {ticket_id}: no ticket file')
    head, body = split_ticket(path)
    parts = sections(body)
    print(f'\n### {path.relative_to(ROOT)}\n{parts.get("Goal", "")}')
    if 'Decisions' in parts: print('Decisions:', parts['Decisions'])
    for pattern in items(head, 'allowed_paths'):
        for file in sorted(ROOT.glob(pattern.strip())):
            if '/src/' in str(file) and file.suffix in ('.ts', '.tsx') and '.test.' not in file.name and file.name != 'index.ts':
                print(f'{file.relative_to(ROOT)} ({len(file.read_text().splitlines())} lines)')
                for line in exports(file): print('   ', line.strip())
    entries = re.split(r'^### ', parts.get('Log', ''), flags=re.M)[1:]
    executor = [e for e in entries if 'Executor' in e.splitlines()[0]][-1:]
    for entry in executor:
        lines = entry.strip().splitlines()
        print('Last executor log:', '\n'.join(lines[:KEEP_LOG_LINES]), f'\n(... {len(lines) - KEEP_LOG_LINES} more lines)' if len(lines) > KEEP_LOG_LINES else '')


def main():
    if len(sys.argv) not in (2, 4): sys.exit(__doc__)
    path = pathlib.Path(sys.argv[1]).resolve()
    head, body = split_ticket(path)
    found, missing = spec_sections(sections(body).get('Context', ''))
    if len(sys.argv) == 4:
        if sys.argv[2] != '--spec': sys.exit(__doc__)
        for n in (int(x) for x in sys.argv[3].split(',')):
            doc, title, start, end = found[n - 1]
            lines, _ = headings(ROOT / doc)
            print(f'\n===== {doc}:{start}-{end} {title}', *lines[start - 1:end], sep='\n')
        return
    print(f'# {path.relative_to(ROOT)}')
    print('\n'.join(l for l in head.splitlines() if not BOILERPLATE.match(l)))
    print(body.strip())
    print('\n# Spec sections named in Context (print with --spec N,M)')
    for n, (doc, title, start, end) in enumerate(found, 1):
        size = sum(len(l) + 1 for l in headings(ROOT / doc)[0][start - 1:end])
        print(f'{n}. {doc}:{start}-{end} {title} ({size / 1000:.0f}k chars)')
    for name in missing: print(f'?  not found: {name}')
    print('\n# Dependencies')
    for ticket_id in items(head, 'depends_on'): dependency(ticket_id.strip())


main()
