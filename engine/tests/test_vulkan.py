"""The Vulkan backend: CrispASR models and single-file downloads."""
import json
import wave
from types import SimpleNamespace
from unittest.mock import Mock

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import model_manager as manager
from app.config import settings

pytestmark = pytest.mark.skipif(settings.backend != 'vulkan', reason='Vulkan backend not selected')

if settings.backend == 'vulkan':
    from app.backends.vulkan import SessionBackend, WhisperBackend, _whisper_tokens
    from app.catalog import CATALOG


def download(name):
    path = manager._repo_dir(name) / CATALOG[name].file
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b'gguf')
    return path


def session_backend(engine, session=None):
    instance = SessionBackend.__new__(SessionBackend)
    instance.engine = engine
    instance.session = session or Mock()
    return instance


def whisper_backend(session):
    instance = WhisperBackend.__new__(WhisperBackend)
    instance.session = session
    return instance


def result(text, start=0.0, end=1.0, tokens=()):
    return SimpleNamespace(text=text, start=start, end=end, tokens=[
        SimpleNamespace(text=t, start=s, end=e, has_timestamps=True) for t, s, e in tokens
    ])


def make_wav(path, samples, rate=16000):
    with wave.open(str(path), 'wb') as stream:
        stream.setnchannels(1)
        stream.setsampwidth(2)
        stream.setframerate(rate)
        stream.writeframes(samples.astype('<i2').tobytes())


def test_download_completeness_and_events(monkeypatch):
    name = 'qwen3-asr-0.6b'
    assert not manager.is_downloaded(name)
    publish = Mock()

    def fetch(repo_id, filename, local_dir, tqdm_class):
        assert (repo_id, filename) == (CATALOG[name].repo, CATALOG[name].file)
        download(name)

    monkeypatch.setattr(manager, 'hf_hub_download', fetch)
    monkeypatch.setattr(manager.broker, 'publish', publish)
    manager._run_download(name)
    assert manager.model_path(name) == manager._repo_dir(name) / CATALOG[name].file
    publish.assert_called_with({'event': 'models'})
    info = next(m for m in manager.list_models() if m.name == name)
    assert info.downloaded and info.size_bytes == 4


def test_failure_stops_downloading_and_allows_retry(monkeypatch):
    name = 'qwen3-asr-0.6b'
    monkeypatch.setattr(manager, 'hf_hub_download', Mock(side_effect=RuntimeError('offline')))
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


def test_cuda_models_are_left_alone():
    cuda = settings.models_dir / 'models--Systran--faster-whisper-tiny' / 'snapshots' / 'abc'
    cuda.mkdir(parents=True)
    download('tiny')
    assert manager.is_downloaded('tiny') and cuda.is_dir()


def test_delete_alias_keeps_other_files_from_the_same_repo():
    turbo = download('turbo')
    tiny = download('tiny')
    assert manager.is_downloaded('large-v3-turbo')
    assert manager.delete_model('large-v3-turbo')
    assert not turbo.exists() and not manager.is_downloaded('turbo')
    assert tiny.is_file()
    assert manager.delete_model('tiny')
    assert not tiny.parent.exists()


def test_speaker_models_are_single_files():
    paths = [download(name) for name in ('pyannote-segmentation-3.0', '3dspeaker-eres2net')]
    assert list(manager.speaker_model_files()) == paths


def test_qwen_detects_language_from_its_transcript():
    session = Mock()
    session.transcribe.return_value = [result('正是因为存在绝对正义，所以我们接受现实的相对正义。')]
    qwen = session_backend('qwen3-asr', session)
    samples = np.full(16000, 0.1, dtype=np.float32)
    segments, language = qwen._infer(samples, 20, None, lambda: None)
    assert language == 'zh'
    assert (segments[0].start, segments[0].end) == (20, 21)
    segments, language = qwen._infer(samples, 20, 'yue', lambda: None)
    assert language == 'yue'
    assert session.transcribe.call_args.kwargs['language'] == 'yue'


def test_silent_chunks_skip_the_decoder():
    qwen = session_backend('qwen3-asr')
    assert qwen._infer(np.zeros(16000, dtype=np.float32), 0, None, lambda: None) == ([], None)
    qwen.session.transcribe.assert_not_called()


def whisper_session(windows, language='de'):
    session = Mock()
    session.transcribe_pcm.side_effect = windows
    session.detected_language = language
    return session


def test_whisper_keeps_the_first_detected_language(tmp_path):
    path = tmp_path / 'input.wav'
    make_wav(path, np.full(65 * 16000, 1000))
    session = whisper_session([[result(' Hallo.', 0, 2)]] * 3)
    segments, language, confidence, duration = whisper_backend(session).transcribe(str(path), None, None, lambda: None)
    assert language == 'de' and duration == 65
    assert [c.kwargs['language'] for c in session.transcribe_pcm.call_args_list] == ['auto', 'de', 'de']
    assert [s.start for s in segments] == [0, 30, 60]


def test_whisper_resumes_at_a_segment_cut_by_the_window(tmp_path):
    path = tmp_path / 'input.wav'
    make_wav(path, np.full(50 * 16000, 1000))
    session = whisper_session([
        [result(' One.', 0, 20), result(' Two', 20, 29.5)],
        [result(' Two three.', 0, 5)],
    ])
    progress = []
    segments, *_ = whisper_backend(session).transcribe(str(path), 'en', progress.append, lambda: None)
    assert [(s.start, s.text) for s in segments] == [(0, 'One.'), (20, 'Two three.')]
    assert len(session.transcribe_pcm.call_args_list[1].args[0]) == 30 * 16000
    assert progress == sorted(progress) and progress[-1] == 1


def test_whisper_tokens_join_split_characters_and_use_dtw_times():
    text = '你好'.encode()
    tokens = [
        SimpleNamespace(raw_text=b'[_BEG_]', dtw_time=None, end=0),
        SimpleNamespace(raw_text=text[:2], dtw_time=0.4, end=0.1),
        SimpleNamespace(raw_text=text[2:], dtw_time=0.5, end=0.1),
        SimpleNamespace(raw_text=b' ok', dtw_time=0.3, end=0.2),
    ]
    assert _whisper_tokens(SimpleNamespace(start=0.1, tokens=tokens)) == [('你好', 0.1, 0.5), (' ok', 0.5, 0.5)]


def test_whisper_job_streams_speaker_segments(tmp_path, monkeypatch):
    import app.speaker_labels as speaker_module
    import app.transcriber as transcriber_module
    from app.main import app
    from app.speaker_labels import SpeakerLabels
    from app.worker import transcriber

    monkeypatch.setattr(manager, "is_downloaded", lambda name: True)
    monkeypatch.setattr(manager, "speaker_model_files", lambda: ())
    monkeypatch.setattr(transcriber_module, "speaker_model_files", lambda: ())
    monkeypatch.setattr(speaker_module, "detect_speakers", lambda *_: SpeakerLabels([
        (0, 1, 7), (1, 2, 3), (2, 3, 7),
    ]))
    session = Mock()
    tokens = [(" Hello", 0.6), (".", 0.8), (" Hi", 1.6), (".", 1.8), (" Welcome.", 2.8)]
    session.transcribe_pcm.return_value = [SimpleNamespace(text=" Hello. Hi. Welcome.", start=0.1, end=3, tokens=[
        SimpleNamespace(raw_text=text.encode(), dtw_time=time, end=None) for text, time in tokens
    ])]
    session.detected_language = "en"
    monkeypatch.setattr(transcriber, "_load", lambda name: whisper_backend(session))
    audio = tmp_path / "talk.wav"
    make_wav(audio, np.full(3 * 16000, 4096))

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
