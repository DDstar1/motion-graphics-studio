#!/usr/bin/env python3
"""Publish bounded, non-secret host telemetry. Never export inspect Config or logs."""
import datetime
import json
import os
from pathlib import Path
import shutil
import ssl
import subprocess
import time

BASE = Path('/opt/clipweave-web')
OUT = BASE / 'monitoring'

def command(*args):
    return subprocess.check_output(args, timeout=8, stderr=subprocess.DEVNULL, text=True)

def atomic(name, value):
    tmp = OUT / (name + '.tmp')
    tmp.write_text(json.dumps(value), encoding='utf-8')
    tmp.chmod(0o644)
    tmp.replace(OUT / name)

def collect():
    OUT.mkdir(mode=0o755, parents=True, exist_ok=True)
    now = datetime.datetime.now(datetime.timezone.utc).isoformat()
    mem = {line.split(':')[0]: int(line.split()[1]) * 1024 for line in Path('/proc/meminfo').read_text().splitlines() if ':' in line and len(line.split()) > 1 and line.split()[1].isdigit()}
    disk = shutil.disk_usage('/')
    ids = command('docker', 'ps', '-aq').split()
    services = []
    for item in json.loads(command('docker', 'inspect', *ids)) if ids else []:
        name = item['Name'].lstrip('/')
        if not (name in ('clipweave-web-blue', 'clipweave-web-green') or name.startswith('clipweave-processor-')):
            continue
        state = item['State']
        services.append(dict(name=name, status=state['Status'], health=state.get('Health', {}).get('Status'), restarts=item['RestartCount'], oom=state.get('OOMKilled', False), started=state['StartedAt'], image=item['Config']['Image'], memoryLimit=item['HostConfig']['Memory']))
    certificates = []
    for name in ('clipweave.xyz', 'web.216-158-233-6.sslip.io', 'processor.216-158-233-6.sslip.io'):
        try:
            cert = ssl._ssl._test_decode_cert('/etc/letsencrypt/live/' + name + '/cert.pem')
            certificates.append(dict(name=name, expires=ssl.cert_time_to_seconds(cert['notAfter'])))
        except (OSError, ssl.SSLError):
            certificates.append(dict(name=name, expires=None))
    revision = (BASE / 'DEPLOYED_REVISION').read_text().strip()
    slot = (BASE / 'active-slot').read_text().strip()
    snapshot = dict(checkedAt=now, revision=revision, slot=slot, uptime=float(Path('/proc/uptime').read_text().split()[0]), load=os.getloadavg()[0], cpus=os.cpu_count(), memoryTotal=mem['MemTotal'], memoryUsed=mem['MemTotal']-mem['MemAvailable'], swapUsed=mem['SwapTotal']-mem['SwapFree'], diskTotal=disk.total, diskUsed=disk.used, services=services, certificates=certificates)
    try:
        history = json.loads((OUT / 'history.json').read_text())
    except (OSError, ValueError):
        history = []
    history.append({key: snapshot[key] for key in ('checkedAt', 'memoryUsed', 'load', 'diskUsed')})
    atomic('history.json', history[-120:])
    events = []
    try:
        for line in (BASE / 'deploy-events.jsonl').read_text().splitlines()[-100:]:
            try:
                events.append(json.loads(line))
            except ValueError:
                pass
    except OSError:
        pass
    snapshot['deployments'] = events[::-1]
    snapshot['history'] = history[-120:]
    atomic('status.json', snapshot)

if __name__ == '__main__':
    collect()
