#!/usr/bin/env python3
"""Fast check of one ticket inside a sandbox: compact output, only the packages the diff touches.

check.py tasks/<ID>-*.md [--quick]   --quick: skip the packages that depend on the changed ones
It does not replace scripts/ai/gate.sh, which runs outside the sandbox before a merge.
"""
import concurrent.futures, json, os, pathlib, re, socket, subprocess, sys, tempfile

ROOT = pathlib.Path(subprocess.check_output(['git', 'rev-parse', '--show-toplevel'], text=True).strip())
BASE = os.environ.get('GATE_BASE', 'develop')
SOCKET = re.compile(r'(listen|connect|bind) (EPERM|EACCES)')
SERVES = re.compile(r'\blisten\(|127\.0\.0\.1|localhost')
COVERED = re.compile(r'^pnpm (-F \S+ )?(--fail-if-no-match )?(typecheck|lint|format:check|test)\b')
SUITE = re.compile(r'^pnpm -F (\S+) (?:--fail-if-no-match )?exec vitest run\b')
OUTSIDE = re.compile(r'docker|vitest\.pg\.config')


def run(command, **env):
    done = subprocess.run(command, shell=isinstance(command, str), cwd=ROOT, capture_output=True, text=True, env={**os.environ, **env})
    return done.returncode, done.stdout + done.stderr


def loopback_blocked():
    try:
        with socket.socket() as probe: probe.bind(('127.0.0.1', 0))
    except PermissionError: return True
    return False


def changed_files():
    base = run(['git', 'merge-base', BASE, 'HEAD'])[1].strip()
    out = run(['git', 'diff', '--name-only', '--diff-filter=d', base])[1] + run(['git', 'ls-files', '--others', '--exclude-standard'])[1]
    return sorted(set(out.split('\n')) - {''})


def packages(files, quick):
    manifests = {p.parent.relative_to(ROOT): json.loads(p.read_text()) for d in ('packages', 'apps') for p in (ROOT / d).glob('*/package.json')}
    names = {m['name']: d for d, m in manifests.items()}
    picked = {d for d in manifests if any(f.startswith(f'{d}/') for f in files)}
    while not quick:
        users = {d for d, m in manifests.items() for dep in {**m.get('dependencies', {}), **m.get('devDependencies', {})} if names.get(dep) in picked}
        if users <= picked: break
        picked |= users
    return {str(d): manifests[d] for d in sorted(picked)}


def tests(folder, blocked_here, changed):
    with tempfile.NamedTemporaryFile(suffix='.json') as report:
        code, out = run(f'pnpm exec vitest run --root {folder} --reporter=json --outputFile={report.name}')
        try: data = json.loads(pathlib.Path(report.name).read_text())
        except ValueError: return code == 0, f'tests {folder}', out[-1500:]
    failures, blocked = [], 0
    for suite in data['testResults']:
        file = os.path.relpath(suite['name'], ROOT)
        failed = [(t['fullName'], '\n'.join(t['failureMessages'])) for t in suite['assertionResults'] if t['status'] == 'failed']
        if suite['status'] == 'failed' and not failed: failed = [('(suite)', suite.get('message', ''))]
        for name, message in failed:
            # Behind a blocked socket some tests only time out.
            hidden = blocked_here and file not in changed and SERVES.search((ROOT / file).read_text())
            if SOCKET.search(message) or hidden: blocked += 1
            else: failures.append(f'{file} > {name}\n    ' + '\n    '.join([l for l in message.splitlines() if 'node_modules' not in l and 'node:' not in l][:6]))
    title = f"tests {folder}: {data['numPassedTests']} passed" + (f', {blocked} need a socket (sandbox, not yours)' if blocked else '')
    unexplained = code != 0 and not failures and not blocked
    return not failures and not unexplained, title, '\n'.join(failures[:8]) or (out[-1500:] if unexplained else '')


def simple(title, command, **env):
    code, out = run(command, **env)
    return code == 0, title, '\n'.join(out.strip().splitlines()[-25:])


def verify_commands(ticket):
    block = re.search(r'^verify:\n((?:  - .*\n)*)', ticket.read_text(), re.M)
    return [l[4:] for l in block[1].splitlines()] if block else []


def main():
    args = [a for a in sys.argv[1:] if a != '--quick']
    if len(args) != 1: sys.exit(__doc__)
    ticket, files = pathlib.Path(args[0]), changed_files()
    picked, blocked_here = packages(files, '--quick' in sys.argv), loopback_blocked()
    code = [f for f in files if re.search(r'\.[cm]?[jt]sx?$', f)]
    jobs = [lambda: simple('scope', ['bash', 'scripts/ai/gate.sh', str(ticket)], GATE_BASE=BASE, GATE_SKIP_CHECKS='1')]
    if code: jobs.append(lambda: simple('eslint', ['pnpm', 'exec', 'eslint', *code]))
    if files: jobs.append(lambda: simple('prettier', ['pnpm', 'exec', 'prettier', '--check', '--ignore-unknown', *files]))
    for folder, manifest in picked.items():
        if 'typecheck' in manifest.get('scripts', {}):
            jobs.append(lambda n=manifest['name']: simple(f'typecheck {n}', ['pnpm', '-F', n, 'typecheck']))
        if 'vitest' in manifest.get('scripts', {}).get('test', ''): jobs.append(lambda f=folder: tests(f, blocked_here, files))
    left = []
    for command in verify_commands(ticket):
        suite = SUITE.match(command)
        if OUTSIDE.search(command): left.append(command)
        elif suite and suite[1] in {m['name'] for m in picked.values()}: continue
        elif not COVERED.match(command): jobs.append(lambda c=command: simple(f'verify: {c}', c))
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        results = list(pool.map(lambda job: job(), jobs))
    for good, title, detail in results:
        print('ok   ' if good else 'FAIL ', title)
        if not good: print('    ' + detail.replace('\n', '\n    '))
    for command in left: print('later', command, '(outside the sandbox)')
    good = all(r[0] for r in results)
    print('CHECK PASS' if good else 'CHECK FAIL')
    sys.exit(0 if good else 1)


main()
