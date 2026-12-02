from types import SimpleNamespace
from unittest.mock import Mock

from fastapi.testclient import TestClient
import pytest
from sqlmodel import create_engine

from app import db, model_manager
from app.catalog import QWEN_ALIGNER, SPEAKER_MODELS
from app.config import settings
from app.main import app
from app.models import Task
from app.qwen_alignment import aligned_segments
from app.schemas import OutputFormat, SourceType
from app.speaker_labels import SpeakerLabels
from app.transformer_backend import timed_segments
from app.worker import transcriber, worker


@pytest.fixture
def task_database(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(db, "engine", create_engine(
        f"sqlite:///{tmp_path}/test.db", connect_args={"check_same_thread": False},
    ))
    db.init_db()


def test_migration_defaults_existing_tasks_to_unlabeled(task_database):
    with db.session_scope() as session:
        session.add(Task(id="old", source_type=SourceType.UPLOAD, model="tiny", output_format=OutputFormat.TXT))
    with db.engine.begin() as connection:
        connection.exec_driver_sql("ALTER TABLE task DROP COLUMN speaker_labels")
    db.init_db()
    with db.session_scope() as session:
        assert session.get(Task, "old").speaker_labels is False


@pytest.mark.parametrize("output_format", ["txt", "srt", "vtt"])
def test_task_exports_speaker_changes(task_database, monkeypatch, output_format):
    import app.speaker_labels as speaker_module
    import app.transcriber as transcriber_module

    monkeypatch.setattr(model_manager, "is_downloaded", lambda name: True)
    monkeypatch.setattr(model_manager, "speaker_model_files", lambda: ())
    monkeypatch.setattr(transcriber_module, "gpu_available", lambda: True)
    monkeypatch.setattr(transcriber_module, "speaker_model_files", lambda: ())
    monkeypatch.setattr(worker, "enqueue", Mock())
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

    client = TestClient(app)
    response = client.post("/api/tasks", data={
        "source_type": "upload", "model": "tiny", "output_format": output_format, "speaker_labels": "true",
    }, files={"file": ("talk.wav", b"fixture", "audio/wav")})
    assert response.status_code == 200
    task_id = response.json()["id"]
    assert client.get(f"/api/tasks/{task_id}").json()["speaker_labels"]
    for name in SPEAKER_MODELS:
        assert client.delete(f"/api/models/{name}").status_code == 409

    worker._process(task_id)
    response = client.get(f"/api/tasks/{task_id}/download")
    assert response.status_code == 200
    assert [line for line in response.text.splitlines() if line.startswith("Speaker ")] == [
        "Speaker 1: Hello.", "Speaker 2: Hi.", "Speaker 1: Welcome.",
    ]
    assert model.transcribe.call_args.kwargs["word_timestamps"]


def test_labeled_qwen_txt_requires_alignment_before_upload(task_database, monkeypatch):
    monkeypatch.setattr(model_manager, "is_downloaded", lambda name: name != QWEN_ALIGNER)
    monkeypatch.setattr("app.routers.tasks.runtime_available", lambda spec: True)
    response = TestClient(app).post("/api/tasks", data={
        "source_type": "upload", "model": "qwen3-asr-0.6b", "output_format": "txt", "speaker_labels": "true",
    }, files={"file": ("talk.wav", b"fixture", "audio/wav")})
    assert response.status_code == 400
    assert QWEN_ALIGNER in response.json()["detail"]
    assert not list(settings.uploads_dir.iterdir())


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
