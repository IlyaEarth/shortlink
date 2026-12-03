#!/bin/bash
# smoke-тест: быстрая проверка, что сервис жив после деплоя
# usage: ./scripts/smoke.sh http://localhost:4000
set -e
BASE="${1:-http://localhost:4000}"

echo "1/3 health/ready..."
curl -sf "$BASE/health/ready" > /dev/null || { echo "FAIL: ready"; exit 1; }

echo "2/3 создать ссылку..."
CODE=$(curl -sf -X POST "$BASE/api/links" -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://smoke.example.com"}' | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])')
[ -n "$CODE" ] || { echo "FAIL: create"; exit 1; }

echo "3/3 редирект..."
STATUS=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/$CODE")
[ "$STATUS" = "302" ] || { echo "FAIL: redirect ($STATUS)"; exit 1; }

echo "SMOKE OK: $BASE работает"
