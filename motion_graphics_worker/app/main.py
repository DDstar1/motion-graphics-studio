"""Flattened Motion Graphics worker for Vast.ai CPU instances.

Runs Remotion directly (no Docker-in-Docker). The sandbox isolation from the
VPS version is replaced by process-level limits: timeout, restricted paths,
and non-root execution. This is acceptable on ephemeral Vast instances that
are destroyed after each render session.
"""
from __future__ import annotations

import hashlib
import http.client
import hmac
import json
import os
import re
import shutil
import sqlite3
import ssl
import subprocess
import tempfile
import threading
import time
import uuid
import zipfile
from pathlib import Path, PurePosixPath
from typing import Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

DB_PATH = Path(os.getenv("MOTION_DB_PATH", "/data/motion-jobs.sqlite3"))
WORK_DIR = Path(os.getenv("MOTION_WORK_DIR", "/scratch"))
API_KEY = os.getenv("MOTION_WORKER_API_KEY", "")
APP_URL = os.getenv("MOTION_APP_URL", "")
CALLBACK_TOKEN = os.getenv("MOTION_CALLBACK_TOKEN", "")
MAX_ZIP_BYTES = 80 * 1024 * 1024
MAX_FILES = 100
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_DURATION_FRAMES = 9000
app = FastAPI(title="ClipWeave Motion Graphics Worker (Vast)", version="1.0.0")
_worker: threading.Thread | None = None
_stop = threading.Event()


class RenderRequest(BaseModel):
    owner_id: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")
    project_id: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")
    version_id: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")
    revision: int = Field(ge=1, le=10000)
    source_zip_base64: str = Field(min_length=1, max_length=67_108_864)
    source_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    duration_in_frames: int = Field(ge=1, le=MAX_DURATION_FRAMES)
    fps: Literal[24, 25, 30, 60] = 30
    width: int = Field(ge=320, le=1920)
    height: int = Field(ge=320, le=1920)
    narration_url: str | None = Field(default=None, max_length=2048)
    reference_urls: list[str] = Field(default_factory=list, max_length=12)
    render_props: dict = Field(default_factory=dict)
    output_upload_url: str = Field(min_length=20, max_length=4096)


def _auth(authorization: str | None):
    if not API_KEY:
        raise HTTPException(503, "Worker API key is not configured")
    supplied = authorization.removeprefix("Bearer ") if authorization else ""
    if not hmac.compare_digest(supplied, API_KEY):
        raise HTTPException(401, "Unauthorized")


def _db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=15)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("""CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
        revision INTEGER NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
        error TEXT, output_path TEXT, source_sha256 TEXT NOT NULL,
        created_at REAL NOT NULL, updated_at REAL NOT NULL,
        UNIQUE(owner_id, project_id, revision))""")
    return db


def _validated_source(zip_bytes: bytes, expected_sha: str, destination: Path):
    if len(zip_bytes) > MAX_ZIP_BYTES:
        raise ValueError("Source archive exceeds the size limit")
    if hashlib.sha256(zip_bytes).hexdigest() != expected_sha:
        raise ValueError("Source archive checksum mismatch")
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(__import__("io").BytesIO(zip_bytes)) as archive:
        members = archive.infolist()
        if not members or len(members) > MAX_FILES:
            raise ValueError("Source archive has an invalid file count")
        names: set[str] = set()
        total = 0
        for item in members:
            path = PurePosixPath(item.filename)
            if path.is_absolute() or ".." in path.parts or "node_modules" in path.parts or "\\" in item.filename:
                raise ValueError("Source archive contains an unsafe path")
            if item.is_dir():
                continue
            if path.suffix.lower() not in {".tsx", ".ts", ".jsx", ".js", ".json", ".css", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".mp3", ".m4a", ".wav", ".txt", ".mp4"}:
                raise ValueError(f"Unsupported source file type: {path.suffix}")
            file_limit = 50 * 1024 * 1024 if path.suffix.lower() == ".mp4" else 25 * 1024 * 1024 if item.filename == "public/assets/narration.m4a" else MAX_FILE_BYTES
            if item.file_size > file_limit:
                raise ValueError("A source or reference file exceeds the 2 MB limit, or narration exceeds 25 MB")
            total += item.file_size
            if total > MAX_ZIP_BYTES:
                raise ValueError("Expanded source exceeds the archive limit")
            if item.filename in names:
                raise ValueError("Source archive has duplicate paths")
            names.add(item.filename)
            out = destination.joinpath(*path.parts)
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(archive.read(item))
    if not {"src/index.ts", "src/Root.tsx"}.issubset(names):
        raise ValueError("Generated source must include src/index.ts and src/Root.tsx")
    (destination / "package.json").write_text('{"name":"generated-motion","private":true,"version":"1.0.0"}')


def _run_render(job_id: str, payload: dict, on_progress: "None | (int) -> None" = None) -> str:
    """Run Remotion directly (no Docker-in-Docker)."""
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    output_dir = WORK_DIR / "results" / job_id
    output_dir.mkdir(parents=True, exist_ok=True)
    out = output_dir / "output.mp4"
    with tempfile.TemporaryDirectory(prefix=f"{job_id}-", dir=WORK_DIR) as tmp:
        root = Path(tmp)
        source = root / "project"
        archive_path = Path(payload["source_archive_path"]).resolve()
        if not archive_path.is_relative_to((DB_PATH.parent / "archives").resolve()):
            raise ValueError("The saved source archive path is invalid")
        if archive_path.stat().st_size > MAX_ZIP_BYTES:
            raise ValueError("Source archive exceeds the size limit")
        _validated_source(archive_path.read_bytes(), payload["source_sha256"], source)
        (source / "render-input.json").write_text(json.dumps({
            "durationInFrames": payload["duration_in_frames"], "fps": payload["fps"],
            "width": payload["width"], "height": payload["height"],
            "narrationUrl": payload.get("narration_url"), "referenceUrls": payload["reference_urls"],
            **payload.get("render_props", {}),
        }))
        total_frames = payload["duration_in_frames"]
        proc = subprocess.Popen(
            ["/usr/local/bin/render-motion", "--input", str(source), "--output", str(out)],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )
        output_lines: list[str] = []
        frame_re = re.compile(r"(\d+)/(\d+)")
        try:
            for line in proc.stdout:
                output_lines.append(line)
                if len(output_lines) > 6000:
                    output_lines = output_lines[-3000:]
                m = frame_re.search(line)
                if m and on_progress:
                    rendered = int(m.group(1))
                    total = int(m.group(2)) or total_frames
                    pct = max(5, min(95, int(rendered / total * 100)))
                    on_progress(pct)
            proc.wait(timeout=900)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            raise RuntimeError("Remotion render timed out after 15 minutes")
        details = "".join(output_lines)[-12000:]
        if proc.returncode or not out.is_file() or out.stat().st_size == 0:
            raise RuntimeError("Remotion render failed: " + details)
        return str(out)


def _upload_output(upload_url: str, filename: str):
    parsed = urlsplit(upload_url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise ValueError("The signed output destination is invalid")
    connection = http.client.HTTPSConnection(parsed.hostname, parsed.port or 443,
        timeout=120, context=ssl.create_default_context())
    try:
        path = parsed.path or "/"
        if parsed.query:
            path += "?" + parsed.query
        size = os.path.getsize(filename)
        connection.putrequest("PUT", path)
        connection.putheader("Content-Type", "video/mp4")
        connection.putheader("Content-Length", str(size))
        connection.endheaders()
        with open(filename, "rb") as source:
            while True:
                chunk = source.read(4 * 1024 * 1024)
                if not chunk:
                    break
                connection.send(chunk)
        response = connection.getresponse()
        response.read(4096)
        if response.status not in (200, 201, 204):
            raise RuntimeError(f"Private R2 output upload failed with HTTP {response.status}")
    finally:
        connection.close()


def _send_callback(job_id: str, version_id: str, status: str, progress: int, error: str | None = None):
    """Send job status callback to app server."""
    if not APP_URL or not CALLBACK_TOKEN:
        return  # Callback not configured; app will poll instead
    try:
        payload = json.dumps({
            "version_id": version_id,
            "job_id": job_id,
            "status": status,
            "progress": progress,
            "error": error,
            "callback_token": CALLBACK_TOKEN
        })
        url = urlsplit(APP_URL + "/api/motion-graphics/callback")
        connection = http.client.HTTPConnection(url.hostname, url.port or 80, timeout=10)
        path = url.path + ("?" + url.query if url.query else "")
        connection.request("POST", path, payload, {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {API_KEY}"
        })
        response = connection.getresponse()
        response.read(1024)
        connection.close()
    except Exception as e:
        # Log but don't crash: callback failure should not block render
        print(f"Callback failed for job {job_id}: {e}", flush=True)


def _process_job(job: sqlite3.Row):
    db = _db()
    job_id = job["id"]
    version_id = None
    try:
        payload = json.loads(job["payload"])
        version_id = payload.get("version_id", job_id)
        db.execute("UPDATE jobs SET status='rendering',progress=5,attempts=attempts+1,updated_at=? WHERE id=?", (time.time(), job_id)); db.commit()
        last_pct = [5]
        def on_progress(pct: int):
            if pct > last_pct[0]:
                last_pct[0] = pct
                try:
                    db.execute("UPDATE jobs SET progress=?,updated_at=? WHERE id=?", (pct, time.time(), job_id)); db.commit()
                except Exception:
                    pass
        output = _run_render(job_id, payload, on_progress=on_progress)
        _upload_output(payload["output_upload_url"], output)
        db.execute("UPDATE jobs SET status='completed',progress=100,output_path=NULL,error=NULL,updated_at=? WHERE id=?",
                   (time.time(), job_id)); db.commit()
        _send_callback(job_id, version_id, "completed", 100)
    except Exception as exc:
        error_msg = str(exc)[-12000:]
        db.execute("UPDATE jobs SET status='failed',progress=100,error=?,updated_at=? WHERE id=?",
                   (error_msg, time.time(), job_id)); db.commit()
        _send_callback(job_id, version_id or job_id, "failed", 100, error_msg)
    finally:
        payload_path = None
        try:
            payload_path = json.loads(job["payload"]).get("source_archive_path")
        except Exception:
            pass
        if payload_path:
            Path(payload_path).unlink(missing_ok=True)
        shutil.rmtree(WORK_DIR / "results" / job_id, ignore_errors=True)
        db.close()


def _loop():
    while not _stop.is_set():
        db = _db()
        stale_before = time.time() - 1200
        db.execute("UPDATE jobs SET status='queued',progress=0,error='Worker restarted during this render; retrying the same source.',updated_at=? WHERE status IN ('starting','rendering') AND updated_at<?",
                   (time.time(), stale_before))
        db.commit()
        row = db.execute("SELECT * FROM jobs WHERE status='queued' ORDER BY created_at LIMIT 1").fetchone()
        claimed = None
        if row:
            cursor = db.execute("UPDATE jobs SET status='starting',updated_at=? WHERE id=? AND status='queued'", (time.time(), row["id"]))
            db.commit()
            if cursor.rowcount:
                claimed = row
        db.close()
        if claimed:
            _process_job(claimed)
        else:
            _stop.wait(1)


@app.on_event("startup")
def start_worker():
    global _worker
    _db().close()
    _worker = threading.Thread(target=_loop, daemon=True)
    _worker.start()


@app.on_event("shutdown")
def stop_worker():
    _stop.set()
    if _worker:
        _worker.join(timeout=3)


@app.get("/healthz")
def health():
    return {"ok": True, "service": "motion-graphics-worker-vast"}


@app.get("/readyz")
def ready(authorization: str | None = Header(default=None)):
    _auth(authorization)
    return {"ok": True, "service": "motion-graphics-worker-vast"}


@app.post("/v1/jobs", status_code=202)
def create_job(body: RenderRequest, authorization: str | None = Header(default=None)):
    _auth(authorization)
    import base64
    try:
        raw = base64.b64decode(body.source_zip_base64, validate=True)
    except Exception as exc:
        raise HTTPException(422, "Invalid base64 source archive") from exc
    if hashlib.sha256(raw).hexdigest() != body.source_sha256:
        raise HTTPException(422, "Source archive checksum mismatch")
    job_id = str(uuid.uuid4())
    now = time.time()
    db = _db()
    try:
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("SELECT id,source_sha256 FROM jobs WHERE owner_id=? AND project_id=? AND revision=?",
                              (body.owner_id, body.project_id, body.revision)).fetchone()
        if existing:
            db.rollback()
            db.close()
            if existing["source_sha256"] == body.source_sha256:
                return {"job_id": existing["id"], "status": "existing"}
            raise HTTPException(409, "A different render already exists for this revision")
        active_total = db.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('queued','starting','rendering')").fetchone()[0]
        active_owner = db.execute("SELECT COUNT(*) FROM jobs WHERE owner_id=? AND status IN ('queued','starting','rendering')", (body.owner_id,)).fetchone()[0]
        if active_total >= 20 or active_owner >= 3:
            db.rollback(); db.close()
            raise HTTPException(429, "The motion render queue is full. Try again shortly.", headers={"Retry-After": "60"})
        archives = DB_PATH.parent / "archives"
        archives.mkdir(parents=True, exist_ok=True)
        archive_path = archives / f"{job_id}.zip"
        archive_path.write_bytes(raw)
        values = body.model_dump(exclude={"source_zip_base64"})
        values["source_archive_path"] = str(archive_path)
        db.execute("INSERT INTO jobs(id,owner_id,project_id,revision,payload,status,source_sha256,created_at,updated_at) VALUES(?,?,?,?,?,'queued',?,?,?)",
                    (job_id, body.owner_id, body.project_id, body.revision, json.dumps(values), body.source_sha256, now, now))
        db.commit()
    except (sqlite3.IntegrityError, HTTPException):
        (DB_PATH.parent / "archives" / f"{job_id}.zip").unlink(missing_ok=True)
        db.close()
        raise
    db.close()
    return {"job_id": job_id, "status": "queued"}


@app.get("/v1/jobs/{job_id}")
def get_job(job_id: str, authorization: str | None = Header(default=None)):
    _auth(authorization)
    db = _db()
    row = db.execute("SELECT id,owner_id,project_id,revision,status,progress,attempts,error,output_path,created_at,updated_at FROM jobs WHERE id=?", (job_id,)).fetchone()
    db.close()
    if not row:
        raise HTTPException(404, "Job not found")
    return dict(row)
