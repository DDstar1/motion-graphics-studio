import unittest
from unittest.mock import patch
from fastapi import HTTPException
from app import main


class ReadinessTests(unittest.TestCase):
    def test_readiness_requires_the_configured_key(self):
        with patch.object(main, "API_KEY", "worker-test-key"):
            for supplied in (None, "Bearer wrong-key"):
                with self.assertRaises(HTTPException) as raised:
                    main.ready(supplied)
                self.assertEqual(raised.exception.status_code, 401)
            self.assertEqual(main.ready("Bearer worker-test-key"), {"ok": True, "service": "motion-graphics-worker-vast"})

    def test_missing_configuration_is_not_ready(self):
        with patch.object(main, "API_KEY", ""):
            with self.assertRaises(HTTPException) as raised:
                main.ready("Bearer worker-test-key")
            self.assertEqual(raised.exception.status_code, 503)

    def test_liveness_does_not_expose_a_key(self):
        self.assertEqual(main.health(), {"ok": True, "service": "motion-graphics-worker-vast"})
