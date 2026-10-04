import os
import tempfile

os.environ['WHISMUR_DATA_DIR'] = tempfile.mkdtemp(prefix='whismur-tests-')
