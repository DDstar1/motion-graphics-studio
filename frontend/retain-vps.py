#!/usr/bin/env python3
"""Remove only obsolete ClipWeave image tags after fresh service checks.

Caller must hold the corresponding deployment lock. Never prune shared Docker
state, force-remove an image, or touch data volumes, secrets or other projects.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess
import urllib.request

def command(*args):
    return subprocess.check_output(args, text=True, timeout=20).strip()

def plan(tags, keep, containers, repositories):
    used = {item['Image'] for item in containers}
    deletions = []
    for tag, image_id in tags:
        repository, _, version = tag.rpartition(':')
        if repository not in repositories or tag in keep:
            continue
        if not re.fullmatch(r'(?:rollback-)?[0-9a-f]{40}', version):
            continue
        # An old alias sharing a protected image can safely be untagged only
        # when another retained tag points at that image.
        retained_id = any(t in keep and ident == image_id for t, ident in tags)
        if image_id in used and not retained_id:
            continue
        deletions.append(tag)
    return sorted(set(deletions))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('service', choices=['web', 'processor'])
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    ids = command('docker', 'ps', '-aq').split()
    containers = json.loads(command('docker', 'inspect', *ids)) if ids else []
    if args.service == 'web':
        base = Path('/opt/clipweave-web')
        slot = (base / 'active-slot').read_text().strip()
        if slot not in ('blue', 'green'):
            raise RuntimeError('Unknown active slot')
        active = next(c for c in containers if c['Name'] == '/clipweave-web-' + slot)
        if not active['State']['Running'] or active['State'].get('Health', {}).get('Status') != 'healthy':
            raise RuntimeError('Current website is not healthy; keeping all images')
        port = 3002 if slot == 'blue' else 3003
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/healthz', timeout=5) as response:
            health = json.load(response)
        if health.get('revision') != (base / 'DEPLOYED_REVISION').read_text().strip():
            raise RuntimeError('Website revision mismatch; keeping all images')
        keep = {c['Config']['Image'] for c in containers if c['Name'] in ('/clipweave-web-blue', '/clipweave-web-green')}
        repositories = {'clipweave-web'}
    else:
        revision = Path('/opt/clipweave-processor/DEPLOYED_REVISION').read_text().strip()
        if not re.fullmatch('[0-9a-f]{40}', revision):
            raise RuntimeError('Unknown processor revision')
        for name in ('/clipweave-processor-api-1', '/clipweave-processor-worker-1'):
            item = next(c for c in containers if c['Name'] == name)
            if not item['State']['Running'] or item['RestartCount'] != 0:
                raise RuntimeError('Processor is not stable; keeping all images')
        command('docker', 'exec', 'clipweave-processor-api-1', 'python', '-c', 'import urllib.request; from app.config import settings; urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:8000/readyz",headers={"Authorization":"Bearer "+settings().api_key.get_secret_value()}),timeout=5)')
        repositories = {'clipweave-processor-api', 'clipweave-processor-worker'}
        keep = {repo + ':' + tag for repo in repositories for tag in ('latest', 'rollback-' + revision)}
        # If the previous-image tags are missing, do not guess which version
        # should be retained for rollback.
        for tag in keep:
            command('docker', 'image', 'inspect', tag)
    raw = command('docker', 'image', 'ls', '--no-trunc', '--format', '{{.Repository}}:{{.Tag}} {{.ID}}')
    tags = [tuple(line.split()) for line in raw.splitlines() if len(line.split()) == 2]
    deletions = plan(tags, keep, containers, repositories)
    print(json.dumps({'service': args.service, 'keep': sorted(keep), 'remove': deletions, 'apply': args.apply}))
    if args.apply:
        for tag in deletions:
            # No force flag: Docker also protects images referenced elsewhere.
            subprocess.run(['docker', 'image', 'rm', tag], check=True, timeout=30)

if __name__ == '__main__':
    main()
