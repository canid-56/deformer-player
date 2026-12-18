"""FastAPI app implementing API.md."""
from __future__ import annotations

import asyncio
import json
import re
import tempfile
import zipfile
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.background import BackgroundTask

from lowmem import patch_attention

from . import fsutil
from .config import CHANNELS, FRONTEND_DIST, SAMPLE_RATE, STEM_LABELS, model_info, settings
from .config import device as config_device
from .jobs import ORIGINAL, TERMINAL, manager

patch_attention()
app = FastAPI(title="DeFormer Player")


def _job(job_id: str):
    job = manager.jobs.get(job_id)
    if not job:
        raise HTTPException(404, "ジョブが見つかりません")
    return job


def _bad(e: Exception):
    raise HTTPException(400, str(e))


# ---------------------------------------------------------------- system / settings / files
@app.get("/api/system")
def system():
    dev = config_device()
    if dev == "cuda":
        p = torch.cuda.get_device_properties(0)
        return dict(device=p.name.replace("NVIDIA GeForce ", ""), vram_gb=round(p.total_memory / 2**30))
    if dev == "mps":
        return dict(device="Apple GPU (MPS・試験的)", vram_gb=None)
    return dict(device="CPU（分離はとても遅いです）", vram_gb=None)


@app.get("/api/stems")
def stems():
    from deformer import SLOT_NAMES
    return [dict(id=s, label=STEM_LABELS[s]) for s in SLOT_NAMES]


@app.get("/api/models")
def models():
    return model_info()


@app.get("/api/settings")
def get_settings():
    return settings.data


@app.put("/api/settings")
async def put_settings(req: Request):
    try:
        return settings.update(await req.json())
    except ValueError as e:
        _bad(e)


@app.post("/api/fs/pick-dir")
async def pick_dir(req: Request):
    body = await req.json()
    return dict(path=await asyncio.to_thread(fsutil.pick_dir, body.get("initial"), body.get("title")))


@app.post("/api/fs/reveal", status_code=204)
async def reveal(req: Request):
    try:
        fsutil.reveal(Path((await req.json())["path"]))
    except ValueError as e:
        _bad(e)


@app.get("/api/fs/list")
async def fs_list(path: str | None = None):
    try:
        return await asyncio.to_thread(fsutil.list_dir, Path(path) if path else settings.input_dir)
    except ValueError as e:
        _bad(e)


@app.get("/api/results")
async def results():
    return [{k: v for k, v in r.items() if k != "source_path"} for r in await asyncio.to_thread(fsutil.list_results)]


@app.post("/api/results/open")
async def open_result(req: Request):
    try:
        job = await asyncio.to_thread(manager.open_folder, Path((await req.json())["path"]))
    except ValueError as e:
        _bad(e)
    return job.to_api()


# ---------------------------------------------------------------- jobs
@app.get("/api/jobs")
def jobs():
    return [j.to_api() for j in manager.list()]


@app.post("/api/jobs")
async def create_job(req: Request):
    ctype = req.headers.get("content-type", "")
    try:
        if ctype.startswith("application/json"):
            b = await req.json()
            job = manager.create(Path(b["path"]), b["model"], list(b["stems"]), float(b.get("overlap", 0.25)))
        else:
            form = await req.form()
            up: UploadFile = form["file"]  # type: ignore[assignment]
            name = re.sub(r'[<>:"/\\|?*]', "_", Path(up.filename or "upload").name)
            dest_dir = settings.output_dir / "_uploads"
            dest_dir.mkdir(parents=True, exist_ok=True)
            dest = dest_dir / name
            n = 1
            while dest.exists():
                n += 1
                dest = dest_dir / f"{Path(name).stem} ({n}){Path(name).suffix}"
            with dest.open("wb") as f:
                while chunk := await up.read(1 << 20):
                    f.write(chunk)
            job = manager.create(dest, str(form["model"]), json.loads(str(form["stems"])),
                                 float(str(form.get("overlap", 0.25))), filename=name)
    except (ValueError, KeyError) as e:
        _bad(e)
    return job.to_api()


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    return _job(job_id).to_api()


@app.delete("/api/jobs/{job_id}", status_code=204)
def cancel_job(job_id: str, keep: bool = False):
    _job(job_id)
    manager.cancel(job_id, keep=keep)


@app.post("/api/jobs/{job_id}/resume")
def resume_job(job_id: str):
    _job(job_id)
    try:
        return manager.resume(job_id).to_api()
    except ValueError as e:
        _bad(e)


@app.get("/api/jobs/{job_id}/events")
async def job_events(job_id: str, request: Request):
    job = _job(job_id)

    async def stream():
        last = -1
        while True:
            if job.version != last:
                last = job.version
                yield f"event: job\ndata: {json.dumps(job.to_api(), ensure_ascii=False)}\n\n"
                if job.status in TERMINAL:
                    return
            if await request.is_disconnected():
                return
            await asyncio.sleep(0.2)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.get("/api/jobs/{job_id}/audio/{stem}")
async def job_audio(job_id: str, stem: str, start: int = 0, end: int | None = None):
    job = _job(job_id)
    if stem != ORIGINAL and stem not in job.stems:
        raise HTTPException(404, f"ステムがありません: {stem}")
    avail = job.available(stem)
    end = avail if end is None else min(end, avail)
    start = max(0, start)
    if start >= end:
        return Response(status_code=204)
    data = await asyncio.to_thread(job.read, stem, start, end)
    data = np.ascontiguousarray(data, dtype="<i2")
    return Response(content=data.tobytes(), media_type="application/octet-stream", headers={
        "X-Sample-Rate": str(SAMPLE_RATE), "X-Channels": str(CHANNELS),
        "X-Start": str(start), "X-End": str(start + len(data)),
        "Access-Control-Expose-Headers": "X-Sample-Rate, X-Channels, X-Start, X-End",
    })


def _require_done(job):
    if job.status not in ("done", "stopped"):
        raise HTTPException(409, "分離が完了していません")


@app.get("/api/jobs/{job_id}/stems/{stem}.wav")
def stem_wav(job_id: str, stem: str):
    job = _job(job_id)
    _require_done(job)
    path = job.stem_path(stem)
    if not path:
        raise HTTPException(404, f"ステムがありません: {stem}")
    return FileResponse(path, filename=f"{stem}{path.suffix}")


@app.get("/api/jobs/{job_id}/zip")
async def job_zip(job_id: str):
    job = _job(job_id)
    _require_done(job)

    def build() -> str:
        tmp = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
        tmp.close()
        with zipfile.ZipFile(tmp.name, "w", zipfile.ZIP_STORED) as z:
            for s in job.stems:
                p = job.stem_path(s)
                if p:
                    z.write(p, f"{s}{p.suffix}")
        return tmp.name

    path = await asyncio.to_thread(build)
    name = Path(job.output_dir).name
    return FileResponse(path, filename=f"{name}_stems.zip", media_type="application/zip",
                        background=BackgroundTask(lambda: Path(path).unlink(missing_ok=True)))


@app.post("/api/jobs/{job_id}/export")
async def job_export(job_id: str, req: Request):
    job = _job(job_id)
    _require_done(job)
    body = await req.json()
    name = re.sub(r'[<>:"/\\|?*]', "_", str(body.get("name") or "remix")).strip() or "remix"
    gains: dict = body.get("gains") or {}

    def render() -> str:
        length = job.done_samples if job.status == "stopped" else job.total_samples
        mix = np.zeros((length, CHANNELS), dtype=np.float32)
        for stem, g in gains.items():
            g = float(g)
            if g <= 1e-5 or stem not in job.files:
                continue
            data = job.files[stem].read_float()[:length]
            mix[: len(data)] += data * g
        out_dir = Path(job.output_dir) / "exports"
        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / f"{name}.wav"
        sf.write(str(out), np.clip(mix, -1, 1), SAMPLE_RATE, subtype="PCM_16")
        return str(out)

    return dict(path=await asyncio.to_thread(render))


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):
    return JSONResponse(status_code=500, content={"detail": f"{type(exc).__name__}: {exc}"})


# ---------------------------------------------------------------- frontend (built)
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
