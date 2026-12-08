#!/usr/bin/env bash
# Runs Titan locally against fake OpenAI/Gemini/Google/OfficeFlow (tests/mock.mjs). No real accounts are touched.
cd "$(dirname "$0")/.."; ROOT=$PWD; T=$ROOT/tests; FAILED=0
if curl -s -m 1 localhost:3999/health >/dev/null 2>&1; then echo "Port 3999 is busy: stop the other Titan first"; exit 1; fi
start() { DATA_DIR=$(mktemp -d) PORT=3999 APP_PASSWORD=secret123 OPENAI_API_KEY=k GEMINI_API_KEY=g GOOGLE_CLIENT_ID=c GOOGLE_CLIENT_SECRET=s \
  GOOGLE_REFRESH_TOKEN=r BASE_URL=http://localhost:3999 OFFICEFLOW_URL=https://office.test OFFICEFLOW_EMAIL=a@b.c OFFICEFLOW_PASSWORD=p \
  MCP_SECRET=abcdefghijklmnop1234 "$@" node --import "$T/mock.mjs" server.js > /dev/null 2>&1 & PID=$!; sleep 1.5; }
stop() { kill $PID 2>/dev/null; wait $PID 2>/dev/null; }
run() { echo "== $1"; out=$(node "$T/$1" 2>&1); code=$?; echo "$out" | grep -E "^FAIL|pass|SPEED" ; if [ $code != 0 ] || echo "$out" | grep -q "^FAIL"; then FAILED=1; echo "$out" | grep -E "Error" | head -3; fi; }
export MCP_SECRET=abcdefghijklmnop1234
start; run api.test.mjs; stop
start; run abuse.test.mjs; stop
start; run mcp.test.mjs; stop
start; run free.test.mjs; stop
start env MOCK_OPENAI_FAIL=1 MOCK_NO_BATCH=1; run fallback.test.mjs; stop
if node -e "require('playwright')" 2>/dev/null; then start; echo "== ui.test.cjs (desktop, iPhone, Android, 360px)"; out=$(node "$T/ui.test.cjs" 2>&1); code=$?; ui=$(echo "$out" | grep -v "ERR_TUNNEL\|503\|401\|off-screen\|NO UI ISSUES"); echo "${ui:-NO UI ISSUES}"; { [ $code != 0 ] || [ -n "$ui" ]; } && FAILED=1; stop; else echo "(playwright not installed: UI test skipped)"; fi
echo; [ $FAILED = 0 ] && echo "ALL TESTS PASSED" || { echo "SOME TESTS FAILED"; exit 1; }
