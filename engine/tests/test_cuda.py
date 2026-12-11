"""The CUDA backend: faster-whisper, Transformers and snapshot downloads."""
import json
import wave
from types import SimpleNamespace
from unittest.mock import Mock

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import model_manager as manager
from app.config import settings

pytestmark = pytest.mark.skipif(settings.backend != 'cuda', reason='CUDA backend not selected')

if settings.backend == 'cuda':
    from app.backends.cuda import TransformerBackend, WhisperBackend
    from app.catalog import CATALOG, validate_options


def snapshot(name, files):
    path = manager._repo_dir(name) / 'snapshots' / 'abc'
    path.mkdir(parents=True)
    for f in files:
        (path / f).write_text('{}')
    return path


def make_wav(path, samples, rate=16000):
    with wave.open(str(path), 'wb') as stream:
        stream.setnchannels(1)
        stream.setsampwidth(2)
        stream.setframerate(rate)
        stream.writeframes(samples.astype('<i2').tobytes())


@pytest.mark.parametrize('language,speaker_labels', [('zh', False), (None, True)])
def test_granite_is_english_only_without_timestamps(language, speaker_labels):
    with pytest.raises(ValueError):
        validate_options('granite-speech-5.0-470m', language, speaker_labels)


def test_download_completeness_and_events(monkeypatch):
    name = 'qwen3-asr-0.6b'
    path = snapshot(name, ['config.json', 'model.safetensors', 'tokenizer.json'])
    assert not manager.is_downloaded(name)
    download = Mock(return_value=str(path))
    publish = Mock()
    monkeypatch.setattr(manager, 'snapshot_download', download)
    monkeypatch.setattr(manager.broker, 'publish', publish)
    manager._run_download(name)
    assert manager.model_path(name) == path
    assert '*.safetensors' in download.call_args.kwargs['allow_patterns']
    publish.assert_called_with({'event': 'models'})
    (path / 'tokenizer.json').unlink()
    assert not manager.is_downloaded(name)


def test_failure_stops_downloading_and_allows_retry(monkeypatch):
    name = 'qwen3-asr-0.6b'
    monkeypatch.setattr(manager, 'snapshot_download', Mock(side_effect=RuntimeError('offline')))
    manager._run_download(name)
    assert not manager.is_downloading(name)
    info = next(m for m in manager.list_models() if m.name == name)
    assert info.download_error == 'offline'
    assert not info.downloading
    thread = Mock()
    monkeypatch.setattr(manager.threading, 'Thread', thread)
    manager.start_download(name)
    assert manager.is_downloading(name)
    thread.return_value.start.assert_called_once()


def test_legacy_whisper_requires_complete_snapshot():
    path = snapshot('tiny', ['model.bin'])
    refs = path.parent.parent / 'refs'
    refs.mkdir()
    (refs / 'main').write_text('abc')
    assert not manager.is_downloaded('tiny')
    for name in ['config.json', 'tokenizer.json', 'vocabulary.json']:
        (path / name).write_text('{}')
    assert manager.model_path('tiny') == path


def test_delete_shared_cache_removes_alias_manifests():
    name = 'large-v3-turbo'
    aliases = [n for n, s in CATALOG.items() if s.repo == CATALOG[name].repo]
    snapshot(name, ['model.bin'])
    manager._manifest(name).parent.mkdir()
    for alias in aliases:
        manager._manifest(alias).write_text('{}')
    assert manager.delete_model(name)
    assert all(not manager._manifest(alias).exists() for alias in aliases)


def test_qwen_decoding_preserves_mandarin_and_forced_language():
    import torch
    backend = TransformerBackend.__new__(TransformerBackend)
    backend.engine = 'qwen3-asr'
    inputs = {'input_ids': torch.tensor([[1, 2]])}
    batch = Mock()
    batch.to.return_value = inputs
    backend.processor = Mock()
    backend.processor.apply_transcription_request.return_value = batch
    backend.processor.decode.return_value = [{'transcription': '你好世界', 'language': None}]
    backend.model = Mock(device='cpu', dtype=torch.float32)
    backend.model.generate.return_value = torch.tensor([[1, 2, 3, 4]])
    segments, language = backend._infer(np.zeros(16000), 20, 'zh', lambda: None)
    assert segments[0].text == '你好世界'
    assert language == 'zh'
    assert backend.processor.decode.call_args.args[0].tolist() == [[3, 4]]


def test_whisper_decoder_dependency_contract(tmp_path):
    from faster_whisper.audio import decode_audio
    path = tmp_path / 'whisper.wav'
    make_wav(path, np.zeros(8000), rate=8000)
    decoded = decode_audio(str(path), sampling_rate=16000)
    assert decoded.shape == (16000,)


def test_whisper_job_streams_speaker_segments(tmp_path, monkeypatch):
    import app.speaker_labels as speaker_module
    import app.transcriber as transcriber_module
    from app.main import app
    from app.speaker_labels import SpeakerLabels
    from app.worker import transcriber

    monkeypatch.setattr(manager, "is_downloaded", lambda name: True)
    monkeypatch.setattr(manager, "speaker_model_files", lambda: ())
    monkeypatch.setattr(transcriber_module, "gpu_available", lambda: True)
    monkeypatch.setattr(transcriber_module, "gpu_memory", lambda: None)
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
    backend = WhisperBackend.__new__(WhisperBackend)
    backend.model = model
    monkeypatch.setattr(transcriber, "_load", lambda name: backend)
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
