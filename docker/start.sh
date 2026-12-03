#!/bin/bash
# Run the internal engine and the public server; stop both when either exits.
set -u

cd /app/engine
uvicorn app.main:app --host 127.0.0.1 --port 8001 &
cd /app
bun server/index.js &

trap 'kill -TERM $(jobs -p) 2>/dev/null' TERM INT
wait -n
status=$?
kill -TERM $(jobs -p) 2>/dev/null
wait
exit "$status"
