import json
import threading
from types import SimpleNamespace
from unittest.mock import Mock

from fastapi.testclient import TestClient

from app import model_manager
from app.catalog import QWEN_ALIGNER, SPEAKER_MODELS
from app.main import app
from app.qwen_alignment import aligned_segments
from app.speaker_labels import SpeakerLabels
from app.transformer_backend import timed_segments
from app.worker import Job, transcriber, worker


def test_whisper_job_streams_speaker_segments(tmp_path, monkeypatch):
    import app.speaker_labels as speaker_module
    import app.transcriber as transcriber_module

    monkeypatch.setattr(model_manager, "is_downloaded", lambda name: True)
    monkeypatch.setattr(model_manager, "speaker_model_files", lambda: ())
    monkeypatch.setattr(transcriber_module, "gpu_available", lambda: True)
    monkeypatch.setattr(transcriber_module, "speaker_model_files", lambda: ())
    monkeypatch.setattr(speaker_module, "detect_speakers", lambda *_: SpeakerLabels([
        (0, 1, 7), (1, 2, 3), (2, 3, 7),
    ]))
    model = Mock()
    words = [
        SimpleNamespace(start=0.1, end=0.8, word=" Hello."),
        SimpleNamespace(start=1.1, end=1.8, word=" Hi."),
        SimpleNamespace(start=2.1, end=2.8, word=" Welcome."),
    ]
    model.transcribe.return_value = (
        iter([SimpleNamespace(start=0, end=3, text=" Hello. Hi. Welcome.", words=words)]),
        SimpleNamespace(duration=3, language="en", language_probability=1),
    )
    monkeypatch.setattr(transcriber, "_load", lambda name: model)
    audio = tmp_path / "talk.wav"
    audio.write_bytes(b"fixture")

    with TestClient(app) as client:
        with client.stream("POST", "/jobs", json={
            "id": "job-1", "audio_path": str(audio), "model": "tiny", "speaker_labels": True,
        }) as response:
            assert response.status_code == 200
            events = [json.loads(line) for line in response.iter_lines() if line]

    assert [e["type"] for e in events][:2] == ["queued", "running"]
    result = events[-1]
    assert result["type"] == "result" and result["language"] == "en" and result["duration"] == 3
    assert [(s["speaker"], s["text"]) for s in result["segments"]] == [
        ("Speaker 1", "Hello."), ("Speaker 2", "Hi."), ("Speaker 1", "Welcome."),
    ]
    assert model.transcribe.call_args.kwargs["word_timestamps"]


def test_speaker_models_protected_while_labeled_job_active(monkeypatch):
    monkeypatch.setattr(model_manager, "is_downloaded", lambda name: True)
    job = Job("job-2", "unused.wav", "tiny", None, True, lambda event: None)
    worker.submit(job)
    try:
        client = TestClient(app)
        for name in SPEAKER_MODELS:
            assert client.delete(f"/models/{name}").status_code == 409
    finally:
        worker.cancel(job.id)


def test_cancelling_running_job_ends_stream(tmp_path, monkeypatch):
    monkeypatch.setattr(model_manager, "is_downloaded", lambda name: True)
    started = threading.Event()

    def transcribe(*args, should_cancel, **kwargs):
        started.set()
        while not should_cancel():
            threading.Event().wait(0.01)
        raise transcriber_module.CancelledError()

    import app.transcriber as transcriber_module
    monkeypatch.setattr(transcriber, "transcribe", transcribe)
    audio = tmp_path / "talk.wav"
    audio.write_bytes(b"fixture")

    with TestClient(app) as client:
        threading.Thread(target=lambda: started.wait(5) and client.post("/jobs/job-3/cancel")).start()
        with client.stream("POST", "/jobs", json={"id": "job-3", "audio_path": str(audio), "model": "tiny"}) as response:
            events = [json.loads(line)["type"] for line in response.iter_lines() if line]
    assert events == ["queued", "running", "cancelled"]


def test_labeled_qwen_requires_alignment(monkeypatch):
    monkeypatch.setattr(model_manager, "is_downloaded", lambda name: name != QWEN_ALIGNER)
    monkeypatch.setattr("app.routers.jobs.runtime_available", lambda spec: True)
    response = TestClient(app).post("/validate", json={"model": "qwen3-asr-0.6b", "speaker_labels": True})
    assert response.status_code == 400
    assert QWEN_ALIGNER in response.json()["detail"]


def test_transformer_cues_split_at_speaker_changes():
    speakers = SpeakerLabels([(20, 21, 0), (21, 22, 1)])
    parakeet = timed_segments([
        {"token": "Hel", "start": 0.2, "end": 0.4},
        {"token": "lo", "start": 0.4, "end": 0.6},
        {"token": " there", "start": 1.1, "end": 1.5},
        {"token": "!", "start": 1.5, "end": 1.5},
    ], 20, 2, speakers.speaker_at)
    qwen = aligned_segments("你好，好久不見！", [
        {"text": "你好", "start_time": 0.2, "end_time": 0.6},
        {"text": "好久不見", "start_time": 1.1, "end_time": 1.5},
    ], 20, 2, speakers.speaker_at)
    assert [(seg.speaker, seg.text) for seg in parakeet] == [("Speaker 1", "Hello"), ("Speaker 2", "there!")]
    assert [(seg.speaker, seg.text) for seg in qwen] == [("Speaker 1", "你好，"), ("Speaker 2", "好久不見！")]
