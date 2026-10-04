import wave
from unittest.mock import Mock

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import model_manager as manager
from app.audio_chunks import decoded_audio, iter_chunks
from app.catalog import CATALOG, validate_options
from app.config import settings
from app.db import init_db
from app.main import app
from app.subtitles import to_srt
from app.transcriber import CancelledError, Transcriber
from app.transformer_backend import TransformerBackend, timed_segments


@pytest.fixture(autouse=True)
def isolated_models(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, 'data_dir', tmp_path)
    settings.models_dir.mkdir()
    settings.uploads_dir.mkdir()
    settings.outputs_dir.mkdir()
    manager._downloads.clear()


def snapshot(name, files):
    path = manager._model_dir(name) / 'snapshots' / 'abc'
    path.mkdir(parents=True)
    for f in files:
        (path / f).write_text('{}')
    return path


@pytest.mark.parametrize('name,fmt,language', [
    ('qwen3-asr-1.7b', 'srt', None),
    ('granite-speech-5.0-470m', 'txt', 'zh'),
    ('parakeet-tdt-0.6b-v3', 'srt', 'en'),
    ('tiny.en', 'txt', 'zh'),
])
def test_rejects_unsupported_options(name, fmt, language):
    with pytest.raises(ValueError):
        validate_options(name, fmt, language)


@pytest.mark.parametrize('name', ['qwen3-asr-0.6b', 'qwen3-asr-1.7b', 'large-v3-turbo'])
def test_english_mandarin_supported(name):
    for language in ('en', 'zh', None):
        validate_options(name, 'txt', language)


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


def make_wav(path, samples, rate=16000):
    with wave.open(str(path), 'wb') as stream:
        stream.setnchannels(1)
        stream.setsampwidth(2)
        stream.setframerate(rate)
        stream.writeframes(samples.astype('<i2').tobytes())


def test_chunks_preserve_all_samples_and_offsets(tmp_path):
    path = tmp_path / 'input.wav'
    samples = np.arange(47 * 16000, dtype=np.int16)
    samples[18 * 16000:19 * 16000] = 0
    make_wav(path, samples)
    with wave.open(str(path), 'rb') as audio:
        chunks = list(iter_chunks(audio, 20))
    assert all(len(data) <= 20 * 16000 for _, data in chunks)
    np.testing.assert_array_equal(np.concatenate([s for _, s in chunks]), samples.astype(np.float32) / 32768)
    offset = 0
    for start, data in chunks:
        assert start == offset / 16000
        offset += len(data)


def test_ffmpeg_resamples_and_cancellation(tmp_path):
    path = tmp_path / 'input.wav'
    make_wav(path, np.zeros(8000), rate=8000)
    with decoded_audio(str(path), lambda: None) as audio:
        assert audio.getframerate() == 16000
        assert audio.getnframes() == 16000
    def cancel():
        raise CancelledError()
    with pytest.raises(CancelledError):
        with decoded_audio(str(path), cancel):
            pytest.fail('Cancelled decoding should not yield audio')


def test_native_token_times_offset_into_subtitles():
    segments = timed_segments([
        {'token': 'Hello', 'start': 0.2, 'end': 0.6},
        {'token': ' world', 'start': 0.6, 'end': 1.2},
        {'token': '.', 'start': 1.2, 'end': 1.2},
    ], 20, 2)
    assert segments[0].text == 'Hello world.'
    assert '00:00:20,200 --> 00:00:21,200' in to_srt(segments)


def test_cancel_before_loading():
    transcriber = Transcriber()
    transcriber._load = Mock()
    with pytest.raises(CancelledError):
        transcriber.transcribe('unused', 'tiny', should_cancel=lambda: True)
    transcriber._load.assert_not_called()


def test_switch_releases_old_model_before_loading(monkeypatch, tmp_path):
    from app import transcriber as module
    transcriber = Transcriber()
    transcriber._model = object()
    transcriber._model_name = 'small'
    monkeypatch.setattr(module, 'gpu_available', lambda: True)
    monkeypatch.setattr(module, 'model_path', lambda name: tmp_path)
    def load(**kwargs):
        assert transcriber._model is None
        assert kwargs['local_files_only']
        assert kwargs['model_size_or_path'] == str(tmp_path)
        return object()
    monkeypatch.setattr(module, 'WhisperModel', load)
    transcriber._load('tiny')
    assert transcriber._model_name == 'tiny'


def test_api_rejects_formats_before_upload(monkeypatch):
    client = TestClient(app)
    response = client.post('/api/tasks', data={'source_type': 'upload', 'model': 'qwen3-asr-1.7b', 'output_format': 'srt'})
    assert response.status_code == 400
    assert 'TXT only' in response.json()['detail']
    assert not list(settings.uploads_dir.iterdir())


def test_catalog_exposes_capabilities():
    client = TestClient(app)
    response = client.get('/api/models')
    assert response.status_code == 200
    info = next(m for m in response.json() if m['name'] == 'qwen3-asr-1.7b')
    assert info['output_formats'] == ['txt']
    assert 'zh' in info['languages']
    assert info['recommended']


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
    segments, language = backend._infer(np.zeros(16000), 20, 'zh', [])
    assert segments[0].text == '你好世界'
    assert language == 'zh'
    assert backend.processor.decode.call_args.args[0].tolist() == [[3, 4]]


def test_chunk_transcription_progress_and_unknown_confidence(tmp_path):
    path = tmp_path / 'input.wav'
    make_wav(path, np.zeros(43 * 16000))
    backend = TransformerBackend.__new__(TransformerBackend)
    backend._infer = Mock(return_value=([], 'zh'))
    progress = []
    segments, language, confidence, duration = backend.transcribe(str(path), None, progress.append, lambda: None)
    assert language == 'zh' and confidence is None and duration == 43
    assert backend._infer.call_count >= 3
    assert progress == sorted(progress) and progress[-1] == 1


def test_create_mandarin_task_and_protect_active_model(tmp_path, monkeypatch):
    from sqlmodel import create_engine
    from app import db
    from app.models import Task
    from app.worker import worker
    monkeypatch.setattr(db, 'engine', create_engine(f'sqlite:///{tmp_path}/test.db', connect_args={'check_same_thread': False}))
    init_db()
    monkeypatch.setattr(manager, 'is_downloaded', lambda name: True)
    enqueue = Mock()
    monkeypatch.setattr(worker, 'enqueue', enqueue)
    client = TestClient(app)
    response = client.post('/api/tasks', data={
        'source_type': 'upload', 'model': 'qwen3-asr-0.6b', 'output_format': 'txt', 'language': ' ZH ',
    }, files={'file': ('speech.wav', b'fixture', 'audio/wav')})
    assert response.status_code == 200
    task_id = response.json()['id']
    enqueue.assert_called_once_with(task_id)
    stored = client.get(f'/api/tasks/{task_id}').json()
    assert stored['created_at'].endswith('Z')
    assert stored['updated_at'].endswith('Z')
    with db.session_scope() as session:
        assert session.get(Task, task_id).forced_language == 'zh'
    response = client.delete('/api/models/qwen3-asr-0.6b')
    assert response.status_code == 409
    assert 'active or queued' in response.json()['detail']


def test_downloading_whisper_alias_cannot_be_deleted():
    manager._downloads['large-v3-turbo'] = {'progress': None, 'error': None}
    assert manager.is_downloading('turbo')
    with pytest.raises(ValueError, match='downloading'):
        manager.delete_model('turbo')


def test_whisper_decoder_dependency_contract(tmp_path):
    from faster_whisper.audio import decode_audio
    path = tmp_path / 'whisper.wav'
    make_wav(path, np.zeros(8000), rate=8000)
    decoded = decode_audio(str(path), sampling_rate=16000)
    assert decoded.shape == (16000,)
