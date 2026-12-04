#!/usr/bin/env python3
"""MOYRE OS Apps Script doPost 호출 도구.

사용법:
  python3 gas_call.py <fn> [json_args_json]
예) python3 gas_call.py login '["owner","Akgkrdud13!"]'
    python3 gas_call.py readChannelsRealtime '["<token>"]'

PROXY 토큰처럼 값이 노출되면 안 되는 인자는 `@file:` 로 파일에서 읽는다.
  python3 gas_call.py marketSetup '["<token>","https://...","@file:/workspace/work/aws/.env.proxy"]'
"""
import json
import sys

import requests

GAS_URL = "https://script.google.com/macros/s/AKfycbzrhCJ_ICw6_8txxxkg59QR-jJs5X5EBPggIrOdu-TA7x9WvLe4hkDoa6676hHjeGOsnw/exec"


def load_args(spec: str):
    if not spec:
        return []
    args = json.loads(spec)
    out = []
    for a in args:
        if isinstance(a, str) and a.startswith("@file:"):
            path = a[len("@file:"):]
            text = open(path, encoding="utf-8").read()
            val = ""
            for line in text.splitlines():
                line = line.strip()
                if line.startswith("PROXY_AUTH_TOKEN="):
                    val = line.split("=", 1)[1].strip()
            if not val:
                raise SystemExit("PROXY_AUTH_TOKEN 을 파일에서 찾지 못했습니다: " + path)
            out.append(val)
        else:
            out.append(a)
    return out


def main():
    fn = sys.argv[1]
    args = load_args(sys.argv[2] if len(sys.argv) > 2 else "")
    body = json.dumps({"fn": fn, "args": args})
    res = requests.post(
        GAS_URL,
        data=body.encode("utf-8"),
        headers={"Content-Type": "text/plain;charset=utf-8"},
        timeout=180,
        allow_redirects=True,
    )
    print("HTTP", res.status_code, "len", len(res.text))
    try:
        data = res.json()
    except ValueError:
        print(res.text[:2000])
        return
    print(json.dumps(data, ensure_ascii=False))


if __name__ == "__main__":
    main()
