#!/usr/bin/env bash
# Runs Titan locally against fake OpenAI/Gemini/Google/OfficeFlow (tests/mock.mjs). No real accounts are touched.
cd "$(dirname "$0")/.."; ROOT=$PWD; T=$ROOT/tests; FAILED=0
if curl -s -m 1 localhost:3999/health >/dev/null 2>&1; then echo "Port 3999 is busy: stop the other Titan first"; exit 1; fi
start() { DATA_DIR=$(mktemp -d) PORT=3999 APP_PASSWORD=secret123 OPENAI_API_KEY=k GEMINI_API_KEY=g GOOGLE_CLIENT_ID=c GOOGLE_CLIENT_SECRET=s \
  GOOGLE_REFRESH_TOKEN=r BASE_URL=http://localhost:3999 OFFICEFLOW_URL=https://office.test OFFICEFLOW_EMAIL=a@b.c OFFICEFLOW_PASSWORD=p \
  MCP_SECRET=abcdefghijklmnop1234 MOCK_DNS=1 "$@" node --import "$T/mock.mjs" server.js > /dev/null 2>&1 & PID=$!; sleep 1.5; }
stop() { kill $PID 2>/dev/null; wait $PID 2>/dev/null; }
run() { echo "== $1"; out=$(node "$T/$1" 2>&1); code=$?; echo "$out" | grep -E "^FAIL|pass|SPEED" ; if [ $code != 0 ] || echo "$out" | grep -q "^FAIL"; then FAILED=1; echo "$out" | grep -E "Error" | head -3; fi; }
export MCP_SECRET=abcdefghijklmnop1234
start; run api.test.mjs; stop
start; run abuse.test.mjs; stop
start; run mcp.test.mjs; stop
start; run free.test.mjs; stop
start env RESEARCH_DAILY_MAX=4 MOCK_RESEARCH_DELAY_MS=400; MOCK_DNS=1 run research.test.mjs; stop
start; run intel.test.mjs; stop
SF=$(mktemp -d); export MOCK_SENT_FILE=$SF/sent.json; start; run security.test.mjs; stop; unset MOCK_SENT_FILE
start; run memory.test.mjs; stop
start env MOCK_EMBED_FAIL=1; MOCK_EMBED_FAIL=1 run memory.test.mjs; stop
NF=$(mktemp -d); export MOCK_SENT_FILE=$NF/sent.json MOCK_PUSH_FILE=$NF/push.json; start env SCHEDULER_TICK_MS=1000 REMINDER_TICK_MS=1000; run notify.test.mjs; stop; unset MOCK_SENT_FILE MOCK_PUSH_FILE
SD=$(mktemp -d); export SCHED_DATA=$SD; start env DATA_DIR=$SD SCHEDULER_TICK_MS=1000; run sched.test.mjs; stop; unset SCHED_DATA
# storage v2: migrate from an old v1 blob -> restart -> rollback -> redis down
RF=$(mktemp); echo '{"titan:db":"{\"notes\":[{\"id\":\"n1\",\"text\":\"purana note v1\",\"tag\":\"\",\"created\":\"2026-01-01T00:00:00Z\"},{\"id\":\"n2\",\"text\":\"doosra note\",\"tag\":\"\",\"created\":\"2026-01-02T00:00:00Z\"}],\"tasks\":[{\"id\":\"old111\",\"title\":\"purana task\",\"done\":false,\"created\":\"2026-01-01T00:00:00Z\"}],\"reminders\":[{\"id\":\"rem001\",\"text\":\"r\",\"at\":\"2030-01-01T00:00:00Z\",\"fired\":false}],\"history\":[],\"meta\":{}}"}' > $RF
R="UPSTASH_REDIS_REST_URL=https://redis.test UPSTASH_REDIS_REST_TOKEN=t MOCK_REDIS_FILE=$RF"
export MOCK_REDIS_FILE=$RF
start env $R; STAGE=migrate run store.test.mjs; stop
start env $R; STAGE=restart run store.test.mjs; stop
start env $R STORE_V2=0; STAGE=rollback run store.test.mjs; stop
python3 -c "import json,sys;d=json.load(open('$RF'));d['titan:v2:index']='{not json';json.dump(d,open('$RF','w'))"
start env $R; STAGE=v2broken run store.test.mjs; stop
start env $R MOCK_REDIS_DOWN=1; STAGE=down run store.test.mjs; stop
unset MOCK_REDIS_FILE
start env MOCK_OPENAI_FAIL=1 MOCK_NO_BATCH=1; run fallback.test.mjs; stop
if node -e "require('playwright')" 2>/dev/null; then start; echo "== ui.test.cjs (desktop, iPhone, Android, 360px)"; out=$(node "$T/ui.test.cjs" 2>&1); code=$?; ui=$(echo "$out" | grep -v "ERR_TUNNEL\|503\|401\|off-screen\|NO UI ISSUES"); echo "${ui:-NO UI ISSUES}"; { [ $code != 0 ] || [ -n "$ui" ]; } && FAILED=1; stop; else echo "(playwright not installed: UI test skipped)"; fi
echo; [ $FAILED = 0 ] && echo "ALL TESTS PASSED" || { echo "SOME TESTS FAILED"; exit 1; }
