#!/usr/bin/env python3
"""Restricted, local environment updates. Never serves values or executes supplied commands."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import socketserver
import subprocess
import tempfile
import threading
import uuid
from http.server import BaseHTTPRequestHandler
from urllib.request import urlopen

BASE = Path('/opt/motionweave-web')
DIRECTORY = BASE / 'environment-control'
SOCKET = DIRECTORY / 'control.sock'
ENV = BASE / '.env'
PROTECTED = {'APP_REVISION', 'NODE_OPTIONS', 'NODE_PATH', 'NODE_EXTRA_CA_CERTS', 'HOSTNAME', 'PORT', 'PATH', 'HOME', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'CLIPWEAVE_SELF_HOSTED', 'CLIPWEAVE_ALLOWED_ORIGINS', 'CLIPWEAVE_ENV_REVISION'}
KEY = re.compile(r'[A-Z][A-Z0-9_]{0,95}\Z')
LOCK = threading.Lock()


def editable(key):
    return bool(KEY.fullmatch(key)) and key not in PROTECTED and not key.startswith('NEXT_PUBLIC_')


def read_env(path=None):
    path = path or ENV
    raw = path.read_bytes()
    if len(raw) > 1024 * 1024:
        raise ValueError('Environment file is too large.')
    values = {}
    for line in raw.decode().splitlines():
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        key, separator, value = line.partition('=')
        if not separator or not KEY.fullmatch(key) or key in values:
            raise ValueError('Environment file needs host-side format review.')
        values[key] = value
    return raw, values


def version(raw):
    return hashlib.sha256(raw).hexdigest()


def atomic(path, raw, mode=0o600):
    fd, name = tempfile.mkstemp(dir=path.parent, prefix='.env-control-')
    try:
        os.fchmod(fd, mode)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def validate_changes(changes):
    if not isinstance(changes, dict) or not 1 <= len(changes) <= 50:
        raise ValueError('Provide between 1 and 50 variable changes.')
    for key, value in changes.items():
        if not isinstance(key, str) or not editable(key):
            raise ValueError('A selected variable is managed by deployment and cannot be edited here.')
        if value is not None and (not isinstance(value, str) or len(value) > 32768 or any(c in value for c in '\r\n\0\v\f\x85\u2028\u2029')):
            raise ValueError('Use a single-line value. Write PEM newlines as literal \\n sequences.')
    return changes


def job():
    try:
        return json.loads((DIRECTORY / 'job.json').read_text())
    except FileNotFoundError:
        return None


def save_job(data):
    atomic(DIRECTORY / 'job.json', json.dumps(data).encode())


def serving_version():
    try:
        slot = (BASE / 'active-slot').read_text().strip()
        if slot not in ('blue', 'green'):
            return None
        port = 3004 if slot == 'blue' else 3005
        with urlopen(f'http://127.0.0.1:{port}/api/healthz', timeout=5) as response:
            return json.load(response).get('environmentRevision')
    except Exception:
        return None


def apply_job(data):
    # Serialize changes with other helper restarts and deployments. deploy-vps.sh
    # owns deploy.lock; holding it here would deadlock the checked restart.
    with (DIRECTORY / 'apply.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            if version(ENV.read_bytes()) != data['version']:
                raise ValueError('The environment changed during restart; host review is required.')
            subprocess.run(['/usr/local/sbin/motionweave-deploy-web', '--reuse-current'],
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=1200)
            if serving_version() != data['id']:
                raise ValueError('The replacement container did not become active.')
            data['status'] = 'completed'
            data['message'] = 'Changes applied. The website passed its startup checks.'
            (DIRECTORY / 'previous.env').unlink(missing_ok=True)
        except Exception:
            backup = DIRECTORY / 'previous.env'
            if backup.exists() and version(ENV.read_bytes()) == data['version']:
                atomic(ENV, backup.read_bytes())
                backup.unlink()
            data['status'] = 'failed'
            data['message'] = 'Changes could not be applied. Existing website traffic was preserved; review the settings and try again.'
        save_job(data)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def respond(self, code, body):
        raw = json.dumps(body).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path != '/environment':
            self.respond(404, {'error': 'Not found.'})
            return
        try:
            raw, values = read_env()
            self.respond(200, {'version': version(raw), 'variables': [
                {'name': key, 'configured': bool(value), 'editable': editable(key),
                 'buildTime': key.startswith('NEXT_PUBLIC_')} for key, value in sorted(values.items())], 'job': job()})
        except Exception:
            self.respond(503, {'error': 'Environment settings require host-side review.'})

    def do_POST(self):
        if self.path != '/environment':
            self.respond(404, {'error': 'Not found.'})
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 128 * 1024:
                raise ValueError('Request is too large.')
            body = json.loads(self.rfile.read(length))
            changes = validate_changes(body.get('changes'))
            with LOCK:
                current = job()
                if current and current['status'] == 'running':
                    self.respond(409, {'error': 'An environment restart is already running.'})
                    return
                raw, values = read_env()
                if body.get('version') != version(raw):
                    self.respond(409, {'error': 'Settings changed. Refresh before applying your edits.'})
                    return
                for key, value in changes.items():
                    if value is None:
                        values.pop(key, None)
                    else:
                        values[key] = value
                identifier = str(uuid.uuid4())
                values['CLIPWEAVE_ENV_REVISION'] = identifier
                updated = ''.join(f'{key}={value}\n' for key, value in values.items()).encode()
                data = {'id': identifier, 'status': 'running', 'keys': sorted(changes),
                        'version': version(updated), 'message': 'Applying settings and checking a replacement website container.'}
                atomic(DIRECTORY / 'previous.env', raw)
                save_job(data)
                atomic(ENV, updated)
                threading.Thread(target=apply_job, args=(data,), daemon=True).start()
                self.respond(202, {'job': data})
        except (ValueError, TypeError, AttributeError, json.JSONDecodeError):
            self.respond(400, {'error': 'Invalid changes. Use valid editable names and single-line values.'})
        except Exception:
            self.respond(503, {'error': 'Environment changes could not be queued.'})


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


if __name__ == '__main__':
    DIRECTORY.mkdir(mode=0o750, parents=True, exist_ok=True)
    os.chown(DIRECTORY, 0, 10001)
    os.chmod(DIRECTORY, 0o750)
    SOCKET.unlink(missing_ok=True)
    with Server(str(SOCKET), Handler) as server:
        os.chown(SOCKET, 0, 10001)
        os.chmod(SOCKET, 0o660)
        pending = job()
        if pending and pending['status'] == 'running':
            threading.Thread(target=apply_job, args=(pending,), daemon=True).start()
        server.serve_forever()
