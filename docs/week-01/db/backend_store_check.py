"""W01-DB-01 · 원광 백엔드(PR #10)의 실제 응답을 DB 계약대로 저장해 보는 대조 스크립트.

원광의 로컬 검사 API를 띄우고, 기훈(PR #7)의 합성 예제를 보낸 뒤 응답을 schema.sql 구조로
저장하고 조회한다. 응답을 DB 행으로 바꾸는 부분(store_response)이 1주차 매핑 초안이다.
제품의 저장 계층이 아니며, 원광의 코드와 기훈의 예제는 수정하지 않는다.

실행 예 (저장소 루트, 두 PR 브랜치를 임시 폴더에 꺼낸 뒤):
    python docs/week-01/db/backend_store_check.py --backend-dir <PR #10의 backend 폴더> \\
        --fixtures-dir <PR #7의 docs/week-01/qa/fixtures/code 폴더>

필요: Python 3.8+, Node 20+. 지문 키는 실행마다 새로 만든 임시 키이며 출력하지 않는다.
"""

import argparse
import json
import os
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from fingerprint import fingerprint  # noqa: E402

CANARIES = (b"VGQA_RAW_7F3A", b"VGQASECRET9C1D")
FAILS = []


def check(label, ok, detail=""):
    print(f"  [{'OK' if ok else 'FAIL'}] {label}" + (f" -> {detail}" if detail else ""))
    if not ok:
        FAILS.append(label)


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")[:-4] + "Z"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def post(port, body: bytes):
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/inspections", data=body, method="POST",
                                 headers={"Content-Type": "application/json; charset=utf-8"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode("utf-8"))


def store_response(con, resp, code, ext, previous, key, requested_at):
    """백엔드 200 응답 1건을 scan_run / scan_run_rule / finding 행으로 저장한다.

    매핑(1주차 초안):
      inspectionId -> scan_run.scan_run_id (그대로)
      status=completed + appliedRules 0개 -> not_applicable, 그 밖의 completed -> completed
      findings[].findingId/ruleId/severity/location.line/location.column -> finding
      appliedRules -> scan_run_rule executed, skippedRules[].reason -> scan_run_rule skipped
      explanation/recommendation/evidence/snippet -> 저장하지 않음 (D3, QA Q3)
    입력 크기·줄 수·지문은 요청을 보낸 쪽이 메모리에 있는 입력으로 계산한다(원문은 저장하지 않음).
    """
    status = resp["status"]
    if status == "completed" and not resp["appliedRules"]:
        status = "not_applicable"
    con.execute(
        "INSERT INTO scan_run (scan_run_id, previous_scan_run_id, status, input_ext, input_size_bytes,"
        " input_line_count, input_fingerprint, requested_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?)",
        (resp["inspectionId"], previous, status, ext, len(code.encode("utf-8")), code.count("\n") + 1,
         fingerprint(key, "it", code), requested_at, now()))
    for rid in resp["appliedRules"]:
        con.execute("INSERT INTO scan_run_rule VALUES (?,?,?,NULL)", (resp["inspectionId"], rid, "executed"))
    for sk in resp["skippedRules"]:
        con.execute("INSERT INTO scan_run_rule VALUES (?,?,?,?)",
                    (resp["inspectionId"], sk["ruleId"], "skipped", sk["reason"]))
    for f in resp["findings"]:
        loc = f.get("location") or {}
        con.execute(
            "INSERT INTO finding (finding_id, scan_run_id, rule_id, severity, line_start, line_end, column_start)"
            " VALUES (?,?,?,?,?,?,?)",
            (f["findingId"], resp["inspectionId"], f["ruleId"], f["severity"],
             loc.get("line"), loc.get("line"), loc.get("column")))
    con.commit()
    return resp["inspectionId"]


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend-dir", required=True, help="PR #10의 backend 폴더 (server.js가 있는 곳)")
    ap.add_argument("--fixtures-dir", required=True, help="PR #7의 docs/week-01/qa/fixtures/code 폴더")
    args = ap.parse_args()

    def fixture(name):
        with open(os.path.join(args.fixtures_dir, name), "rb") as f:
            return f.read()

    work = tempfile.mkdtemp(prefix="vg-db-check-")
    db_path = os.path.join(work, "check.sqlite3")
    con = sqlite3.connect(db_path)
    con.execute("PRAGMA foreign_keys = ON")
    with open(os.path.join(HERE, "schema.sql"), encoding="utf-8") as f:
        con.executescript(f.read())

    port = free_port()
    env = dict(os.environ, VG_PORT=str(port))
    server = subprocess.Popen(["node", "server.js"], cwd=args.backend_dir, env=env,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    key = secrets.token_bytes(32)  # 이번 실행에만 쓰는 임시 키. 출력·저장하지 않는다
    try:
        line = server.stdout.readline().decode("utf-8", "replace").strip()
        print(f"Python {sys.version.split()[0]} · SQLite {sqlite3.sqlite_version} · 백엔드 시작: {line}")
        time.sleep(0.2)

        def run(name, previous=None):
            code = fixture(name).decode("utf-8")
            requested_at = now()
            st, resp = post(port, json.dumps({"code": code}).encode("utf-8"))
            ext = name.rsplit(".", 1)[-1]
            if st != 200:
                print(f"  {name}: HTTP {st} {resp['error']['code']} -> 실행 행 만들지 않음")
                return None, st, resp
            rid = store_response(con, resp, code, ext, previous, key, requested_at)
            print(f"  {name}: HTTP 200 -> 저장 {rid} (발견 {len(resp['findings'])}건,"
                  f" 적용 {resp['appliedRules']}, 미적용 {[s['ruleId'] for s in resp['skippedRules']]})")
            return rid, st, resp

        print("\n[요청과 저장]")
        r1, _, resp1 = run("C01-has-issues.html")
        r2, _, _ = run("C01-has-issues.html", previous=r1)          # 같은 입력 재검사
        r3, _, _ = run("C03-has-issues-fixed.html", previous=r1)    # 수정한 입력 재검사
        r4, _, _ = run("C02-clean.html")
        r5, _, _ = run("C04-not-applicable.py")
        r6, _, _ = run("C10-log-canary.js")
        _, st_empty, resp_empty = run("C05-empty.txt")
        bad = b'{"code":"' + fixture("C07-unreadable.bin") + b'"}'
        st_bad, resp_bad = post(port, bad)
        print(f"  C07-unreadable.bin: HTTP {st_bad} {resp_bad['error']['code']} -> 실행 행 만들지 않음")
    finally:
        server.terminate()
        out, _ = server.communicate(timeout=5)

    print("\n[대조 1] 백엔드 ID가 바뀌지 않고 저장됨")
    stored = {r[0] for r in con.execute("SELECT finding_id FROM finding WHERE scan_run_id = ?", (r1,))}
    sent = {f["findingId"] for f in resp1["findings"]}
    check("C01 응답의 findingId와 저장된 finding_id가 같음", stored == sent and len(sent) > 0, f"{len(sent)}건")
    ids = [r1, r2, r3, r4, r5, r6] + [r[0] for r in con.execute("SELECT finding_id FROM finding")]
    check("모든 inspectionId·findingId가 64자 이하", max(len(i) for i in ids) <= 64, f"최대 {max(len(i) for i in ids)}자")
    print("    " + " | ".join(["finding_id", "rule_id", "severity", "line", "column"]))
    for row in con.execute("SELECT finding_id, rule_id, severity, line_start, column_start FROM finding WHERE scan_run_id = ?", (r1,)):
        print("    " + " | ".join(str(v) for v in row))

    print("\n[대조 2] 상태 대응 (DB-3)")
    rows = con.execute("SELECT scan_run_id, status, finding_count, executed_rule_count, skipped_rule_count"
                       " FROM scan_run_summary ORDER BY requested_at").fetchall()
    names = {r1: "C01", r2: "C01 재검사", r3: "C03 재검사", r4: "C02", r5: "C04", r6: "C10"}
    print("    예제 | status | 발견 | 실행 규칙 | 미적용 규칙")
    for r in rows:
        print(f"    {names[r[0]]} | {r[1]} | {r[2]} | {r[3]} | {r[4]}")
    st = {r[0]: r[1] for r in rows}
    check("C04(.py)는 not_applicable로 저장(문제 없음과 구별)", st[r5] == "not_applicable")
    check("빈 입력 C05는 HTTP 422이고 실행 행이 없음", st_empty == 422 and len(rows) == 6,
          f"{resp_empty['error']['code']}, 실행 {len(rows)}건")
    check("읽을 수 없는 입력 C07은 HTTP 400이고 실행 행이 없음", st_bad == 400 and len(rows) == 6)
    reason = con.execute("SELECT skip_reason FROM scan_run_rule WHERE scan_run_id = ? AND outcome = 'skipped'", (r5,)).fetchone()
    check("미적용 이유가 백엔드 문구 그대로 저장됨", reason is not None, reason[0] if reason else "")

    print("\n[대조 3] 재검사 연결과 HMAC 지문 (DB-2, Q-DB2 B)")
    fp = {r[0]: r[1] for r in con.execute("SELECT scan_run_id, input_fingerprint FROM scan_run")}
    prev = {r[0]: r[1] for r in con.execute("SELECT scan_run_id, previous_scan_run_id FROM scan_run")}
    check("재검사 2건이 첫 실행을 previous_scan_run_id로 가리킴", prev[r2] == r1 and prev[r3] == r1)
    check("같은 입력(C01 두 번)은 같은 지문", fp[r1] == fp[r2])
    check("수정한 입력(C03)은 다른 지문", fp[r1] != fp[r3])
    check("지문 형식 hmac-sha256:<키 ID>:<64자리>", all(v.startswith("hmac-sha256:it:") and len(v) == 79 for v in fp.values()))
    same = con.execute("SELECT COUNT(*) FROM finding WHERE scan_run_id = ?", (r2,)).fetchone()[0]
    check("같은 입력 재검사의 발견 수가 첫 실행과 같음", same == len(sent), f"{same}건")
    n = con.execute("SELECT COUNT(*) FROM finding_comparison").fetchone()[0]
    print(f"  비교 행 {n}건: 백엔드에 재검사(전후 비교) API가 아직 없어 저장하지 않음")

    con.close()
    print("\n[대조 4] 원문·비밀값이 DB 파일에 남지 않음 (D3, QA Q-C12의 DB 부분)")
    with open(db_path, "rb") as f:
        raw = f.read()
    for c in CANARIES:
        check(f"DB 파일에서 {c.decode()} 0건", raw.count(c) == 0, f"{raw.count(c)}건")
    check("DB 파일에 C01 원문 한 줄도 없음", fixture("C01-has-issues.html").splitlines()[0] not in raw)
    srv = out or b""
    for c in CANARIES:
        check(f"백엔드 표준 출력에서 {c.decode()} 0건 (참고)", srv.count(c) == 0, f"{srv.count(c)}건")

    os.remove(db_path)
    os.rmdir(work)
    print(f"\n결과: 실패 {len(FAILS)}건" + (f" - {FAILS}" if FAILS else " · 모든 확인 통과"))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
