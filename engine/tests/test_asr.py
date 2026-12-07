import wave
from unittest.mock import Mock

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import model_manager as manager
from app.audio_chunks import decoded_audio, iter_chunks
from app.catalog import CATALOG, QWEN_ALIGNER, validate_options
from app.config import settings
from app.main import app
from app.transcriber import CancelledError, Transcriber
from app.transformer_backend import TransformerBackend, timed_segments


@pytest.fixture(autouse=True)
def isolated_models(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, 'data_dir', tmp_path)
    settings.models_dir.mkdir()
    manager._downloads.clear()


def snapshot(name, files):
    path = manager._model_dir(name) / 'snapshots' / 'abc'
    path.mkdir(parents=True)
    for f in files:
        (path / f).write_text('{}')
    return path


@pytest.mark.parametrize('name,language,speaker_labels', [
    ('qwen3-asr-1.7b', 'ar', True),
    (QWEN_ALIGNER, None, False),
    ('granite-speech-5.0-470m', 'zh', False),
    ('granite-speech-5.0-470m', None, True),
    ('parakeet-tdt-0.6b-v3', 'en', False),
    ('tiny.en', 'zh', False),
])
def test_rejects_unsupported_options(name, language, speaker_labels):
    with pytest.raises(ValueError):
        validate_options(name, language, speaker_labels)


@pytest.mark.parametrize('name', ['qwen3-asr-0.6b', 'qwen3-asr-1.7b', 'large-v3-turbo'])
def test_english_mandarin_supported(name):
    for language in ('en', 'zh', None):
        validate_options(name, language)
        validate_options(name, language, speaker_labels=True)
    validate_options('qwen3-asr-0.6b', 'ar')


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
    assert (segments[0].start, segments[0].end) == (20.2, 21.2)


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


def test_waits_for_free_vram_before_loading(monkeypatch):
    from app import transcriber as module
    gb = 1024 ** 3
    readings = iter([(1 * gb, 12 * gb), (2 * gb, 12 * gb), (5 * gb, 12 * gb)])
    monkeypatch.setattr(module, 'gpu_memory', lambda: next(readings))
    monkeypatch.setattr(module, '_VRAM_POLL_SECONDS', 0)
    waits = []
    Transcriber()._wait_for_vram('large-v3-turbo', lambda: None, waits.append)
    assert waits == [True, False]


def test_vram_wait_times_out(monkeypatch):
    from app import transcriber as module
    monkeypatch.setattr(module, 'gpu_memory', lambda: (1024 ** 3, 12 * 1024 ** 3))
    monkeypatch.setattr(settings, 'vram_wait_seconds', 0)
    with pytest.raises(RuntimeError, match='Not enough free GPU memory'):
        Transcriber()._wait_for_vram('large-v3-turbo', lambda: None, None)


def test_validate_rejects_unsupported_options():
    client = TestClient(app)
    response = client.post('/validate', json={'model': 'granite-speech-5.0-470m', 'speaker_labels': True})
    assert response.status_code == 400
    assert 'Speaker labels require' in response.json()['detail']
    response = client.post('/validate', json={'model': 'tiny'})
    assert response.status_code == 400
    assert 'not downloaded' in response.json()['detail']


def test_catalog_exposes_capabilities():
    client = TestClient(app)
    response = client.get('/models')
    assert response.status_code == 200
    info = next(m for m in response.json() if m['name'] == 'qwen3-asr-1.7b')
    assert info['timestamps']
    assert info['alignment_model'] == QWEN_ALIGNER
    assert not info['alignment_downloaded']
    assert 'zh' in info['timestamp_languages']
    aligner = next(m for m in response.json() if m['name'] == QWEN_ALIGNER)
    assert aligner['role'] == 'alignment' and not aligner['timestamps']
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


def test_active_jobs_protect_their_models(monkeypatch):
    from app.worker import Job, worker
    monkeypatch.setattr(manager, 'is_downloaded', lambda name: True)
    events = []
    job = Job('job-1', 'unused.wav', 'qwen3-asr-0.6b', 'zh', False, events.append)
    worker.submit(job)
    try:
        client = TestClient(app)
        for name in ('qwen3-asr-0.6b', QWEN_ALIGNER):
            response = client.delete(f'/models/{name}')
            assert response.status_code == 409
            assert 'active or queued' in response.json()['detail']
    finally:
        assert worker.cancel(job.id)
    assert [e['type'] for e in events] == ['queued', 'cancelled']
    assert not worker.cancel(job.id)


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


def test_missing_aligner_rejected_only_for_speaker_labels(monkeypatch):
    from app import transcriber as module
    monkeypatch.setattr(manager, 'is_downloaded', lambda name: name != QWEN_ALIGNER)
    monkeypatch.setattr('app.routers.jobs.runtime_available', lambda spec: True)
    client = TestClient(app)
    assert client.post('/validate', json={'model': 'qwen3-asr-0.6b'}).status_code == 200
    response = client.post('/validate', json={'model': 'qwen3-asr-0.6b', 'speaker_labels': True})
    assert response.status_code == 400 and QWEN_ALIGNER in response.json()['detail']
    monkeypatch.setattr(module, 'model_path', lambda name: None)
    transcriber = Transcriber()
    transcriber._load = Mock()
    with pytest.raises(RuntimeError, match=QWEN_ALIGNER):
        transcriber.transcribe('unused', 'qwen3-asr-0.6b', speaker_labels=True)
    transcriber._load.assert_not_called()


@pytest.mark.parametrize('text,words', [
    ("Hello, world! It's well-known.", ['Hello', 'world', "It's", 'wellknown']),
    ('你好，世界！欢迎使用 Qwen。', ['你', '好', '世', '界', '欢', '迎', '使', '用', 'Qwen']),
])
def test_alignment_preserves_punctuation_and_offsets(text, words):
    from app.qwen_alignment import aligned_segments
    tokens = [{'text': word, 'start_time': i * .3 + .1, 'end_time': i * .3 + .35} for i, word in enumerate(words)]
    segments = aligned_segments(text, tokens, 20, 10)
    assert ''.join(s.text for s in segments).replace(' ', '') == text.replace(' ', '')
    assert segments[0].start == 20.1
    assert all(20 <= s.start < s.end <= 30 for s in segments)
    assert all(a.end <= b.start for a, b in zip(segments, segments[1:]))


def test_alignment_clamps_times_and_rejects_unmatched_or_untimed_text():
    from app.qwen_alignment import aligned_segments
    segments = aligned_segments('你好', [
        {'text': '你', 'start_time': -1, 'end_time': .5},
        {'text': '好', 'start_time': .2, 'end_time': 20},
    ], 5, 1)
    assert segments[0].start == 5 and segments[0].end == 6
    with pytest.raises(RuntimeError, match='match'):
        aligned_segments('你好', [{'text': '错', 'start_time': 0, 'end_time': 1}], 0, 1)
    with pytest.raises(RuntimeError, match='timing'):
        aligned_segments('你好', [{'text': '你好', 'start_time': 0, 'end_time': 0}], 0, 1)


@pytest.mark.parametrize('cancel_alignment', [False, True])
def test_two_pass_alignment_releases_asr_and_offsets_audio(tmp_path, monkeypatch, cancel_alignment):
    import weakref
    from app import qwen_alignment
    from app.segments import Segment
    path = tmp_path / 'input.wav'
    original = np.arange(43 * 16000, dtype=np.int16)
    make_wav(path, original)
    backend = TransformerBackend.__new__(TransformerBackend)
    backend.model = Mock()
    backend.processor = Mock()
    old_model = weakref.ref(backend.model)
    old_processor = weakref.ref(backend.processor)
    backend._infer = lambda samples, offset, language, stopping: ([Segment(offset, offset + len(samples) / 16000, '你好。')], 'zh')
    calls = []
    released = []

    class Aligner:
        def __init__(self, path):
            assert old_model() is None and old_processor() is None

        def align(self, samples, text, language, offset, speaker_at=None):
            assert language == 'zh' and text == '你好。'
            start = round(offset * 16000)
            np.testing.assert_array_equal(samples, original[start:start + len(samples)].astype(np.float32) / 32768)
            calls.append(offset)
            return [Segment(offset + .1, offset + .5, text)]

        def release(self):
            released.append(True)

    monkeypatch.setattr(qwen_alignment, 'QwenAligner', Aligner)
    progress = []
    def check_cancel():
        if cancel_alignment and calls:
            raise CancelledError()
    if cancel_alignment:
        with pytest.raises(CancelledError):
            backend.transcribe(str(path), None, progress.append, check_cancel, alignment_path=tmp_path)
    else:
        segments, language, confidence, duration = backend.transcribe(str(path), None, progress.append, check_cancel, alignment_path=tmp_path)
        assert len(segments) >= 3 and language == 'zh' and duration == 43
        assert calls == sorted(calls) and calls[-1] >= 36
        assert progress == sorted(progress) and progress[-1] == 1
    assert released == [True]


@pytest.mark.parametrize('error', [None, CancelledError(), RuntimeError('alignment failure')])
def test_aligned_jobs_do_not_cache_released_backend(tmp_path, monkeypatch, error):
    from app import transcriber as module
    monkeypatch.setattr(module, 'model_path', lambda name: tmp_path)
    transcriber = Transcriber()
    backend = Mock()
    backend.transcribe = Mock(side_effect=error, return_value=([], 'en', None, 1))
    transcriber._model = backend
    transcriber._model_name = 'qwen3-asr-0.6b'
    if error:
        with pytest.raises(type(error)):
            transcriber.transcribe('unused', 'qwen3-asr-0.6b')
    else:
        transcriber.transcribe('unused', 'qwen3-asr-0.6b')
    backend.release.assert_called_once()
    assert not transcriber.is_loaded()


@pytest.mark.parametrize('detected', [None, 'ar'])
def test_unalignable_language_keeps_chunk_timing(tmp_path, monkeypatch, detected):
    from app import qwen_alignment
    from app.segments import Segment
    path = tmp_path / 'speech.wav'
    make_wav(path, np.zeros(16000))
    backend = TransformerBackend.__new__(TransformerBackend)
    backend._infer = Mock(return_value=([Segment(0, 1, 'text')], detected))
    monkeypatch.setattr(qwen_alignment, 'QwenAligner', Mock(side_effect=AssertionError('aligner loaded')))
    segments, *_ = backend.transcribe(str(path), None, None, lambda: None, alignment_path=tmp_path)
    assert [(s.start, s.end, s.text) for s in segments] == [(0, 1, 'text')]


def test_alignment_failure_falls_back_per_chunk(tmp_path, monkeypatch):
    from app import qwen_alignment
    from app.segments import Segment
    path = tmp_path / 'speech.wav'
    make_wav(path, np.zeros(43 * 16000))
    backend = TransformerBackend.__new__(TransformerBackend)
    backend._infer = lambda samples, offset, language, stopping: ([Segment(offset, offset + len(samples) / 16000, 'hi')], 'en')

    class Aligner:
        def __init__(self, path):
            pass

        def align(self, samples, text, language, offset, speaker_at=None):
            if offset == 0:
                raise qwen_alignment.AlignmentError('no match')
            return [Segment(offset + .1, offset + .5, text, speaker_at(offset + .1, offset + .5))]

        def release(self):
            pass

    monkeypatch.setattr(qwen_alignment, 'QwenAligner', Aligner)
    segments, *_ = backend.transcribe(
        str(path), None, None, lambda: None, alignment_path=tmp_path,
        speaker_at=lambda start, end: 'Speaker 1' if start < 1 else 'Speaker 2',
    )
    assert segments[0].start == 0 and segments[0].end > 15 and segments[0].speaker == 'Speaker 1'
    assert all(s.end - s.start == pytest.approx(.4) and s.speaker == 'Speaker 2' for s in segments[1:])


def test_subtitle_cancellation_immediately_after_asr_load_releases_model(tmp_path, monkeypatch):
    from app import transcriber as module
    monkeypatch.setattr(module, 'model_path', lambda name: tmp_path)
    transcriber = Transcriber()
    backend = Mock()
    transcriber._model = backend
    transcriber._model_name = 'qwen3-asr-0.6b'
    with pytest.raises(CancelledError):
        transcriber.transcribe('unused', 'qwen3-asr-0.6b', should_cancel=Mock(side_effect=[False, True]))
    backend.transcribe.assert_not_called()
    backend.release.assert_called_once()
    assert not transcriber.is_loaded()
