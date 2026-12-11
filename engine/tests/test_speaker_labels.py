import json
import threading

from fastapi.testclient import TestClient

from app import model_manager
from app.catalog import QWEN_ALIGNER, SPEAKER_MODELS
from app.main import app
from app.backends.common import timed_segments
from app.qwen_alignment import aligned_segments
from app.speaker_labels import SpeakerLabels
from app.worker import Job, transcriber, worker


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
    response = TestClient(app).post("/validate", json={"model": "qwen3-asr-0.6b", "speaker_labels": True})
    assert response.status_code == 400
    assert QWEN_ALIGNER in response.json()["detail"]


def test_cues_split_at_speaker_changes():
    speakers = SpeakerLabels([(20, 21, 0), (21, 22, 1)])
    parakeet = timed_segments([
        ("Hel", 0.2, 0.4), ("lo", 0.4, 0.6), (" there", 1.1, 1.5), ("!", 1.5, 1.5),
    ], 20, 2, speakers.speaker_at)
    qwen = aligned_segments("你好，好久不見！", [("你好", 0.2, 0.6), ("好久不見", 1.1, 1.5)], 20, 2, speakers.speaker_at)
    assert [(seg.speaker, seg.text) for seg in parakeet] == [("Speaker 1", "Hello"), ("Speaker 2", "there!")]
    assert [(seg.speaker, seg.text) for seg in qwen] == [("Speaker 1", "你好，"), ("Speaker 2", "好久不見！")]
