import atexit
import os
import shutil
import tempfile

_tmp_dir = tempfile.mkdtemp(prefix='whismur-tests-')
os.environ['WHISMUR_DATA_DIR'] = _tmp_dir
atexit.register(shutil.rmtree, _tmp_dir, ignore_errors=True)

import pytest


@pytest.fixture(autouse=True)
def isolated_models(tmp_path, monkeypatch):
    from app import model_manager
    from app.config import settings

    monkeypatch.setattr(settings, 'data_dir', tmp_path)
    settings.models_dir.mkdir()
    model_manager._downloads.clear()
