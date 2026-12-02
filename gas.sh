#!/bin/sh
# doPost 호출: POST → 302 Location을 GET으로 따라가 JSON을 얻는다
URL='https://script.google.com/macros/s/AKfycbzrhCJ_ICw6_8txxxkg59QR-jJs5X5EBPggIrOdu-TA7x9WvLe4hkDoa6676hHjeGOsnw/exec'
BODY="$1"
LOC=$(curl -s -m 30 -o /dev/null -D - -X POST "$URL" -H 'Content-Type: text/plain;charset=utf-8' --data-binary "$BODY" | tr -d '\r' | sed -n 's/^location: //p')
if [ -z "$LOC" ]; then echo '{"error":"no location"}'; exit 1; fi
curl -s -m 60 "$LOC"
