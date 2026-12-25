"""Shared base for ClipWeave standalone tool workers.

Provides a Vast-compatible local model server skeleton, R2 signed-URL
helpers, a callback reporter that POSTs status updates back to
the ClipWeave API, and structured startup logging matching the render
worker's ``[ClipWeave startup]`` format so the frontend can track
boot progress (image → downloading → booting → ready).

Each tool worker imports this module and registers its own /process endpoint.
"""

import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable, Optional

import httpx

PORT = int(os.environ.get("MODEL_SERVER_PORT", "18289"))
LOG_FILE = Path("/tmp/clipweave-tool-worker.log")
MAX_BODY_BYTES = 50 * 1024 * 1024  # 50 MB JSON payload cap
CALLBACK_TIMEOUT = 15
R2_TIMEOUT = 600  # 10 min for large video downloads/uploads
_PROCESS_LOCK = threading.Lock()
HAS_ARIA2C = shutil.which("aria2c") is not None

R2_PUBLIC_URL = os.environ.get(
    "R2_MODEL_URL",
    "https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev",
)


# ---------------------------------------------------------------------------
# Structured startup logging — matches the render worker format so the
# frontend's startup-progress.ts can parse tool worker boot stages.
# ---------------------------------------------------------------------------

def _safe_payload(payload: dict) -> dict:
    """Payload summary for logs: signed URLs reduced to host + path."""
    out = {}
    for k, v in (payload or {}).items():
        if k == "log_sink":
            out[k] = "<set>" if v else None
        elif isinstance(v, str) and v.startswith(("http://", "https://")):
            out[k] = v.split("?", 1)[0]
        else:
            out[k] = v
    return out


# Shared debug log table (Supabase REST insert). Configured from the env or
# from the ``log_sink`` the platform sends with each job.
_LOG_SINK: dict = {
    "url": os.environ.get("CLIPWEAVE_DEBUG_LOG_URL", ""),
    "key": os.environ.get("CLIPWEAVE_DEBUG_LOG_KEY", ""),
}
_LOG_SOURCE = "worker:" + os.environ.get("CONTAINER_ID", os.environ.get("HOSTNAME", "tool"))


def configure_log_sink(sink) -> None:
    if isinstance(sink, dict) and sink.get("url") and sink.get("key"):
        _LOG_SINK["url"], _LOG_SINK["key"] = str(sink["url"]), str(sink["key"])


def _send_log(row: dict) -> None:
    try:
        httpx.post(
            _LOG_SINK["url"], json=row, timeout=5,
            headers={"apikey": _LOG_SINK["key"], "Prefer": "return=minimal"},
        )
    except Exception:
        pass  # logging must never break a job


def log_event(event: str, level: str = "info", **fields):
    """Diagnostic log line; grep worker logs for '[ClipWeave tool]'.

    Also written to the shared debug log table when a sink is configured.
    """
    line = json.dumps(fields, default=str)
    print("[ClipWeave tool] " + event + " " + line, flush=True)
    if _LOG_SINK["url"] and _LOG_SINK["key"]:
        row = {
            "source": _LOG_SOURCE, "event": event, "level": level,
            "job_id": str(fields.get("job_id")) if fields.get("job_id") else None,
            "data": json.loads(line),
        }
        threading.Thread(target=_send_log, args=(row,), daemon=True).start()


def _report_failure(payload: dict, message: str) -> None:
    """Tell the platform a job failed so it is not left waiting forever."""
    callback_url, job_id = payload.get("callback_url"), payload.get("job_id")
    if callback_url and job_id:
        report_status(callback_url, "failed", job_id=job_id, error=message[:1000])


def report_startup(stage: str, **fields):
    """Emit a structured startup event the platform can parse."""
    print("[ClipWeave startup] " + json.dumps({"stage": stage, **fields}), flush=True)


def download_model_from_r2(r2_key: str, dest: Path, *,
                           model_index: int = 0, model_total: int = 0) -> bool:
    """Download a model file from the public R2 mirror using aria2c x16.

    Returns True on success, False on failure (caller should fall back to HF).
    Emits structured progress events when model_index/model_total are given.
    """
    url = f"{R2_PUBLIC_URL.rstrip('/')}/Workers_source_model/{r2_key}"
    dest.parent.mkdir(parents=True, exist_ok=True)

    if model_index and model_total:
        report_startup("downloading", model_index=model_index, model_total=model_total)

    if HAS_ARIA2C:
        cmd = [
            "aria2c", "-x", "16", "-s", "16",
            "--max-tries=3", "--retry-wait=5",
            "--file-allocation=none", "--console-log-level=warn",
            "-d", str(dest.parent), "-o", dest.name,
            url,
        ]
    else:
        cmd = [
            "curl", "-fL", "-C", "-",
            "--retry", "3", "--retry-delay", "5",
            "-o", str(dest),
            url,
        ]
    try:
        print(f"[ClipWeave] Trying R2: {r2_key}", flush=True)
        subprocess.run(cmd, check=True, timeout=1800)
        if dest.is_file() and dest.stat().st_size > 0:
            if model_index and model_total:
                report_startup("downloading", model_index=model_index,
                               model_total=model_total, percent=100)
            print(f"[ClipWeave] Downloaded from R2: {r2_key}", flush=True)
            return True
        dest.unlink(missing_ok=True)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as exc:
        print(f"[ClipWeave] R2 failed ({exc}), falling back to HF", flush=True)
        dest.unlink(missing_ok=True)
    return False


# ---------------------------------------------------------------------------
# R2 helpers – download/upload via signed URLs
# ---------------------------------------------------------------------------

def download_from_r2(signed_url: str, dest: Path) -> Path:
    """Stream-download a file from an R2 signed URL."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    with httpx.stream("GET", signed_url, timeout=R2_TIMEOUT, follow_redirects=True) as resp:
        resp.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in resp.iter_bytes(chunk_size=8192):
                f.write(chunk)
    return dest


def upload_to_r2(signed_url: str, src: Path, content_type: str = "video/mp4") -> None:
    """Upload a file to an R2 signed URL via PUT."""
    with open(src, "rb") as f:
        resp = httpx.put(
            signed_url,
            content=f,
            headers={"Content-Type": content_type},
            timeout=R2_TIMEOUT,
        )
        resp.raise_for_status()


# ---------------------------------------------------------------------------
# Callback reporter – POST status updates to ClipWeave
# ---------------------------------------------------------------------------

def report_status(callback_url: str, status: str, **extra):
    """POST a status update to ClipWeave. Fire-and-forget on failure."""
    body = {"status": status, **extra}
    t0 = time.time()
    try:
        resp = httpx.post(callback_url, json=body, timeout=CALLBACK_TIMEOUT)
        log_event(
            "callback_sent", status=status, job_id=extra.get("job_id"),
            url=callback_url.split("?", 1)[0], http_status=resp.status_code,
            response=resp.text[:300], ms=int((time.time() - t0) * 1000),
        )
    except Exception as e:
        log_event("callback_failed", level="error", status=status, job_id=extra.get("job_id"),
                  url=callback_url.split("?", 1)[0], error=repr(e))


# ---------------------------------------------------------------------------
# FFmpeg helpers
# ---------------------------------------------------------------------------

def probe_video(path: Path) -> dict:
    """Return duration, width, height, fps from ffprobe."""
    cmd = [
        "ffprobe", "-v", "quiet", "-print_format", "json",
        "-show_format", "-show_streams", str(path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(result.stdout)
    video_stream = next(
        (s for s in data.get("streams", []) if s.get("codec_type") == "video"),
        {},
    )
    duration = float(data.get("format", {}).get("duration", 0))
    width = int(video_stream.get("width", 0))
    height = int(video_stream.get("height", 0))
    r_frame_rate = video_stream.get("r_frame_rate", "30/1")
    num, den = r_frame_rate.split("/")
    fps = float(num) / float(den) if float(den) else 30.0
    return {"duration": duration, "width": width, "height": height, "fps": fps}


def _rate(value) -> float:
    """ffprobe rate string ("30000/1001") -> float, 0.0 when unknown."""
    try:
        num, den = str(value).split("/")
        return float(num) / float(den) if float(den) else 0.0
    except (ValueError, ZeroDivisionError):
        return 0.0


def video_timing(path: Path) -> dict:
    """Frame rates and frame count of the first video stream.

    Browser recordings (MediaRecorder WebM) and some phone clips declare a
    1000 fps timebase or no average rate. Tools that rebuild the video from
    its frames copy that declared rate, so the result plays far too fast.
    """
    result = subprocess.run([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-count_packets",
        "-show_entries", "stream=r_frame_rate,avg_frame_rate,nb_read_packets:format=duration",
        "-of", "json", str(path),
    ], capture_output=True, text=True, check=True)
    data = json.loads(result.stdout)
    stream = (data.get("streams") or [{}])[0]
    duration = float((data.get("format") or {}).get("duration") or 0)
    frames = int(stream.get("nb_read_packets") or 0)
    declared, average = _rate(stream.get("r_frame_rate")), _rate(stream.get("avg_frame_rate"))
    measured = frames / duration if frames and duration > 0 else 0.0
    return {"declared": declared, "average": average, "measured": measured,
            "frames": frames, "duration": duration}


def needs_constant_frame_rate(timing: dict) -> bool:
    """True when the declared rate would not reproduce the real duration."""
    actual = timing["average"] if 0 < timing["average"] <= 240 else timing["measured"]
    if actual <= 0:
        return False
    declared = timing["declared"]
    return not (0 < declared <= 240) or abs(declared - actual) / actual > 0.05


def constant_frame_rate_copy(source: Path, dest: Path, timing: dict) -> float:
    """Re-encode the video stream at its real average rate (no audio).

    Returns the frame rate used. Quality loss is negligible at CRF 12 and the
    copy is only an intermediate for upscaling.
    """
    actual = timing["average"] if 0 < timing["average"] <= 240 else timing["measured"]
    fps = round(min(max(actual, 1.0), 120.0), 3)
    subprocess.run([
        "ffmpeg", "-y", "-v", "error", "-i", str(source), "-map", "0:v:0", "-an",
        "-vf", f"fps={fps}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12",
        "-pix_fmt", "yuv420p", str(dest),
    ], capture_output=True, text=True, check=True)
    return fps


def has_audio(video_path: Path) -> bool:
    """True when the file has at least one audio stream."""
    result = subprocess.run([
        "ffprobe", "-v", "error", "-select_streams", "a",
        "-show_entries", "stream=index", "-of", "csv=p=0", str(video_path),
    ], capture_output=True, text=True, check=True)
    return bool(result.stdout.strip())


def extract_audio(video_path: Path, out_path: Path, *, start: float = 0, duration: float | None = None) -> Path:
    """Extract audio track as WAV for Whisper."""
    subprocess.run([
        "ffmpeg", "-y", "-ss", str(start),
        *(["-t", str(duration)] if duration is not None else []), "-i", str(video_path),
        "-vn", "-acodec", "pcm_s16le", "-ar", "16000", "-ac", "1",
        str(out_path),
    ], capture_output=True, check=True)
    return out_path


def extract_frames(video_path: Path, out_dir: Path, fps: float = 1.0, *, start: float = 0, duration: float | None = None) -> list[Path]:
    """Extract frames at the given fps rate."""
    out_dir.mkdir(parents=True, exist_ok=True)
    pattern = str(out_dir / "frame_%05d.jpg")
    subprocess.run([
        "ffmpeg", "-y", "-ss", str(start),
        *(["-t", str(duration)] if duration is not None else []), "-i", str(video_path),
        "-vf", f"fps={fps}", "-q:v", "2",
        pattern,
    ], capture_output=True, check=True)
    return sorted(out_dir.glob("frame_*.jpg"))


# ---------------------------------------------------------------------------
# Local model server – Vast PyWorker sits in front of this
# ---------------------------------------------------------------------------

# Registry for tool-specific process handlers
_process_handler: Optional[Callable] = None


def register_handler(fn: Callable):
    """Register the tool-specific process function.

    The function receives the parsed JSON payload and a Path to a temp
    directory for scratch files.  It must return a dict with the result.
    """
    global _process_handler
    _process_handler = fn


class ModelHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            log_event("health_check", client=self.client_address[0])
            self._respond(200, {"ready": True})
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path != "/process":
            log_event("unknown_route", path=self.path)
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_BODY_BYTES:
            log_event("bad_request_size", length=length)
            self._respond(413, {"error": "Invalid request size"})
            return
        payload = None
        try:
            payload = json.loads(self.rfile.read(length))
            if payload.get("benchmark") is not True:
                configure_log_sink(payload.get("log_sink"))
                log_event("process_received", payload=_safe_payload(payload),
                          lock_busy=_PROCESS_LOCK.locked())
            if payload.get("benchmark") is True:
                time.sleep(1)
                self._respond(200, {"benchmark": True})
                return
            if _process_handler is None:
                self._respond(500, {"error": "No handler registered"})
                return
            t0 = time.time()
            with _PROCESS_LOCK:
                with tempfile.TemporaryDirectory(prefix="clipweave-") as tmpdir:
                    result = _process_handler(payload, Path(tmpdir))
            log_event("process_done", job_id=payload.get("job_id"),
                      seconds=round(time.time() - t0, 1),
                      result={k: (v if not isinstance(v, str) or len(v) < 200 else f"<{len(v)} chars>")
                              for k, v in (result or {}).items()})
            if isinstance(result, dict) and result.get("error"):
                _report_failure(payload, str(result["error"]))
            self._respond(200, result)
        except (ValueError, json.JSONDecodeError) as e:
            log_event("process_bad_request", level="error", error=str(e), traceback=traceback.format_exc())
            if isinstance(payload, dict):
                _report_failure(payload, str(e))
            self._respond(400, {"error": str(e)})
        except Exception as e:
            log_event("process_error", level="error", job_id=payload.get("job_id") if isinstance(payload, dict) else None,
                      error=repr(e), traceback=traceback.format_exc())
            if isinstance(payload, dict):
                _report_failure(payload, f"Worker error: {e}")
            self._respond(500, {"error": str(e)})

    def _respond(self, status, body):
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format, *args):
        pass  # suppress per-request logs


# ---------------------------------------------------------------------------
# Direct mode — the platform rents this machine itself and talks to the worker
# over authenticated HTTPS on port 18290 (same boundary as the render worker).
# ---------------------------------------------------------------------------

DIRECT_PORT = 18290
_READY = threading.Event()
_STARTUP_FAILED = threading.Event()
_STATE = {"last_activity": time.time(), "job_id": None}
_ACCEPTED_JOBS: dict = {}  # job_id -> accepted time; makes resubmission idempotent


def _run_direct_job(payload: dict) -> None:
    """Process one job in the background; the lock is already held."""
    try:
        configure_log_sink(payload.get("log_sink"))
        log_event("process_received", payload=_safe_payload(payload), mode="direct")
        t0 = time.time()
        with tempfile.TemporaryDirectory(prefix="clipweave-") as tmpdir:
            result = _process_handler(payload, Path(tmpdir))
        log_event("process_done", job_id=payload.get("job_id"), seconds=round(time.time() - t0, 1),
                  error=(result or {}).get("error") if isinstance(result, dict) else None)
        if isinstance(result, dict) and result.get("error"):
            _report_failure(payload, str(result["error"]))
    except Exception as e:
        log_event("process_error", level="error", job_id=payload.get("job_id"),
                  error=repr(e), traceback=traceback.format_exc())
        _report_failure(payload, f"Worker error: {e}")
    finally:
        _STATE["job_id"] = None
        _STATE["last_activity"] = time.time()
        _PROCESS_LOCK.release()


def _direct_health(tool_name: str) -> dict:
    busy = _PROCESS_LOCK.locked()
    return {
        "protocol": "tools-1",
        "section_support": True,
        "cuda_verified": tool_name == "unified-tools" and _READY.is_set(),
        "tool": tool_name,
        "ready": _READY.is_set(),
        "startup_failed": _STARTUP_FAILED.is_set(),
        "busy": busy,
        "job_id": _STATE["job_id"],
        "idle_seconds": 0 if busy else int(time.time() - _STATE["last_activity"]),
    }


def _direct_submit(payload) -> tuple:
    if not isinstance(payload, dict) or not payload.get("job_id") or not payload.get("callback_url"):
        return 400, {"error": "Invalid tool request"}
    job_id = str(payload["job_id"])
    if job_id in _ACCEPTED_JOBS:
        return 200, {"accepted": True, "duplicate": True}
    if not _READY.is_set():
        return 503, {"error": "Worker is starting"}
    if _process_handler is None:
        return 500, {"error": "No handler registered"}
    if not _PROCESS_LOCK.acquire(blocking=False):
        return 409, {"error": "Worker is busy"}
    _ACCEPTED_JOBS[job_id] = time.time()
    _STATE["job_id"] = job_id
    threading.Thread(target=_run_direct_job, args=(payload,), daemon=True).start()
    return 202, {"accepted": True}


def _start_direct_server(tool_name: str) -> None:
    import hmac
    import ssl

    secret = os.environ.get("CLIPWEAVE_WORKER_SECRET", "")
    cert = os.environ.get("CLIPWEAVE_WORKER_TLS_CERT", "")
    key = os.environ.get("CLIPWEAVE_WORKER_TLS_KEY", "")
    if len(secret) < 32 or not cert or not key:
        raise RuntimeError("Direct mode needs CLIPWEAVE_WORKER_SECRET and the worker TLS certificate/key")

    class DirectHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            pass  # never log credentials or signed URLs

        def _respond(self, status, body):
            data = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _authorized(self):
            return hmac.compare_digest(self.headers.get("Authorization", "").encode(),
                                       ("Bearer " + secret).encode())

        def do_GET(self):
            if not self._authorized():
                return self._respond(401, {"error": "Unauthorized"})
            if self.path != "/clipweave/health":
                return self._respond(404, {"error": "Not found"})
            self._respond(200, _direct_health(tool_name))

        def do_POST(self):
            if not self._authorized():
                return self._respond(401, {"error": "Unauthorized"})
            if self.path != "/clipweave/process":
                return self._respond(404, {"error": "Not found"})
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_BODY_BYTES:
                    return self._respond(413, {"error": "Invalid request size"})
                status, body = _direct_submit(json.loads(self.rfile.read(length)))
                self._respond(status, body)
            except (ValueError, json.JSONDecodeError):
                self._respond(400, {"error": "Invalid tool request"})
            except Exception as e:
                log_event("direct_submit_error", level="error", error=repr(e))
                self._respond(503, {"error": "Worker cannot accept the request"})

    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    with tempfile.TemporaryDirectory() as directory:
        for name, value in [("cert.pem", cert), ("key.pem", key)]:
            path = os.path.join(directory, name)
            with open(path, "w") as f:
                f.write(value.replace("\\n", "\n"))
            os.chmod(path, 0o600)
        context.load_cert_chain(os.path.join(directory, "cert.pem"), os.path.join(directory, "key.pem"))
    server = ThreadingHTTPServer(("0.0.0.0", DIRECT_PORT), DirectHandler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"[ClipWeave] Authenticated HTTPS tool API listening on port {DIRECT_PORT}", flush=True)


def run_direct_worker(tool_name: str, load_model_fn: Callable) -> None:
    """Direct mode: no Vast PyWorker; models load, then jobs arrive over HTTPS."""
    report_startup("booting")
    log_event("worker_start", tool=tool_name, mode="direct", port=DIRECT_PORT,
              callback_secret_set=bool(os.environ.get("TOOL_JOB_CALLBACK_SECRET")))
    _start_direct_server(tool_name)
    try:
        load_model_fn()
        _READY.set()
        _STATE["last_activity"] = time.time()
        report_startup("ready")
        print("CLIPWEAVE_READY", flush=True)
        log_event("worker_ready", tool=tool_name, mode="direct")
    except Exception:
        _STARTUP_FAILED.set()
        print("CLIPWEAVE_STARTUP_FAILED", flush=True)
        log_event("startup_failed", level="error", tool=tool_name, traceback=traceback.format_exc())
    while True:  # the HTTPS server runs on a daemon thread
        time.sleep(3600)


# ---------------------------------------------------------------------------
# Worker entry point
# ---------------------------------------------------------------------------

def run_worker(tool_name: str, load_model_fn: Callable, route: str = "/process"):
    """Start the local model server + Vast PyWorker.

    *load_model_fn* is called once at startup to download/load model weights.
    Emits structured ``[ClipWeave startup]`` events so the platform can track
    boot progress through image pull → model download → booting → ready.

    With ``CLIPWEAVE_TOOL_DIRECT=1`` (set by the platform when it rents the
    machine itself) the PyWorker is skipped; see :func:`run_direct_worker`.
    """
    if os.environ.get("CLIPWEAVE_TOOL_DIRECT") == "1":
        return run_direct_worker(tool_name, load_model_fn)

    from vastai import BenchmarkConfig, HandlerConfig, LogActionConfig, Worker, WorkerConfig

    LOG_FILE.touch()
    report_startup("booting")
    log_event("worker_start", tool=tool_name, port=PORT, route=route,
              callback_secret_set=bool(os.environ.get("TOOL_JOB_CALLBACK_SECRET")))

    server = ThreadingHTTPServer(("127.0.0.1", PORT), ModelHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def _load():
        try:
            load_model_fn()
            report_startup("ready")
            LOG_FILE.write_text("CLIPWEAVE_READY\n", encoding="utf-8")
            print(f"[ClipWeave] {tool_name} model loaded", flush=True)
        except Exception as e:
            print(f"[ClipWeave] {tool_name} model failed: {e}", flush=True)
            log_event("startup_failed", level="error", tool=tool_name, traceback=traceback.format_exc())
            LOG_FILE.write_text("CLIPWEAVE_STARTUP_FAILED\n", encoding="utf-8")

    threading.Thread(target=_load, daemon=True).start()

    Worker(WorkerConfig(
        model_server_url="http://127.0.0.1",
        model_server_port=PORT,
        model_log_file=str(LOG_FILE),
        model_healthcheck_url="/health",
        handlers=[
            HandlerConfig(
                route=route,
                allow_parallel_requests=False,
                max_queue_time=120.0,
                benchmark_config=BenchmarkConfig(
                    generator=lambda: {"benchmark": True},
                ),
            ),
        ],
        log_action_config=LogActionConfig(
            on_load=["CLIPWEAVE_READY"],
            on_error=["CLIPWEAVE_STARTUP_FAILED"],
            on_info=[],
        ),
    )).run()
