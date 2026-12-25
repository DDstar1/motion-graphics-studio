import importlib.util
import json
from pathlib import Path
import socket
import tempfile
import threading
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('env_control', Path(__file__).resolve().parents[1] / 'env-control.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class EnvironmentTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.directory = Path(self.tmp.name)
        self.env = self.directory / '.env'
        self.env.write_text('API_KEY=private-test-value\nSETTING=old\nNEXT_PUBLIC_URL=https://example.test\n')
        self.control = self.directory / 'control'
        self.control.mkdir()
        self.patchers = [patch.object(m, 'ENV', self.env), patch.object(m, 'DIRECTORY', self.control)]
        for p in self.patchers:
            p.start()

    def tearDown(self):
        for p in self.patchers:
            p.stop()
        self.tmp.cleanup()

    def test_protected_keys_multiline_and_invalid_names_cannot_be_applied(self):
        for changes in ({'NODE_OPTIONS': '--require evil'}, {'NEXT_PUBLIC_URL': 'changed'}, {'A; touch X': 'x'}, {'A': 'x\nSECOND=value'}, {'A': 'x\0'}):
            with self.assertRaises(ValueError):
                m.validate_changes(changes)
        self.assertEqual(m.validate_changes({'NEW_KEY': 'literal $(command); a=b'}), {'NEW_KEY': 'literal $(command); a=b'})

    def test_values_remain_literal_and_atomic_files_are_private(self):
        m.atomic(self.env, b'A=literal $(command); a=b\n')
        self.assertEqual(m.read_env()[1]['A'], 'literal $(command); a=b')
        self.assertEqual(self.env.stat().st_mode & 0o777, 0o600)

    def test_failed_health_restart_restores_previous_environment_without_logging_values(self):
        original = self.env.read_bytes()
        m.atomic(self.control / 'previous.env', original)
        self.env.write_text('SETTING=new\n')
        data = {'id': 'job', 'status': 'running', 'version': m.version(self.env.read_bytes()), 'keys': ['SETTING']}
        with patch.object(m.subprocess, 'run') as run, patch.object(m, 'serving_version', return_value=None):
            run.return_value.returncode = 1
            m.apply_job(data)
            self.assertEqual(run.call_args.args[0], ['/usr/local/sbin/clipweave-deploy-web', '--reuse-current'])
        self.assertEqual(self.env.read_bytes(), original)
        self.assertEqual(m.job()['status'], 'failed')
        self.assertNotIn('private-test-value', json.dumps(m.job()))

    def test_successful_checked_restart_clears_private_backup(self):
        m.atomic(self.control / 'previous.env', b'OLD=secret\n')
        data = {'id': 'job', 'status': 'running', 'version': m.version(self.env.read_bytes()), 'keys': ['SETTING']}
        with patch.object(m.subprocess, 'run') as run, patch.object(m, 'serving_version', return_value='job'):
            run.return_value.returncode = 0
            m.apply_job(data)
        self.assertEqual(m.job()['status'], 'completed')
        self.assertFalse((self.control / 'previous.env').exists())

    def test_local_status_never_returns_values_and_stale_writes_are_rejected(self):
        path = str(self.control / 'test.sock')
        with m.Server(path, m.Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            def call(method, body=None):
                raw = json.dumps(body).encode() if body else b''
                with socket.socket(socket.AF_UNIX) as sock:
                    sock.connect(path)
                    sock.sendall(f'{method} /environment HTTP/1.0\r\nHost: local\r\nContent-Length: {len(raw)}\r\n\r\n'.encode() + raw)
                    response = b''
                    while True:
                        part = sock.recv(4096)
                        if not part:
                            break
                        response += part
                    return response
            try:
                status = call('GET')
                self.assertIn(b'API_KEY', status)
                self.assertNotIn(b'private-test-value', status)
                self.assertIn(b'409', call('POST', {'version': 'stale', 'changes': {'SETTING': 'new'}}))
                self.assertIn(b'SETTING=old', self.env.read_bytes())
                with patch.object(m, 'apply_job'):
                    accepted = call('POST', {'version': m.version(self.env.read_bytes()), 'changes': {'SETTING': 'new-private'}})
                    self.assertIn(b'202', accepted)
                    self.assertIn(b'SETTING=new-private', self.env.read_bytes())
                    self.assertNotIn(b'new-private', call('GET'))
                    self.assertIn(b'409', call('POST', {'version': m.version(self.env.read_bytes()), 'changes': {'SETTING': 'other'}}))
            finally:
                server.shutdown()
                thread.join()


if __name__ == '__main__':
    unittest.main()
