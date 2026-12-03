import atexit
import os
import shutil
import tempfile

_tmp_dir = tempfile.mkdtemp(prefix='whismur-tests-')
os.environ['WHISMUR_DATA_DIR'] = _tmp_dir
atexit.register(shutil.rmtree, _tmp_dir, ignore_errors=True)
