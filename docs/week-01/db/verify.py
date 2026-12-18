"""VibeGuard W01-DB-01 데이터 계약 검증 스크립트.

schema.sql과 seed.sql로 SQLite DB를 실제로 만들고, DB-1~DB-5 조회와 제약 위반 시험을 실행한다.
Python 3.8 이상의 표준 라이브러리만 쓴다. 설치할 것은 없다.

실행:
    python docs/week-01/db/verify.py              # 메모리 DB
    python docs/week-01/db/verify.py --db out.db  # 파일 DB (이미 있는 파일은 덮어쓰지 않는다)

모든 확인이 통과하면 종료 코드 0, 하나라도 실패하면 1이다.
"""

import argparse
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from fingerprint import fingerprint  # noqa: E402

FAILS = []

# 시험 전용 키. 실제 서버 키가 아니며 제품에 쓰지 않는다.
TEST_KEY = b"vg-w01-test-key-not-for-production"
TEST_KEY_ID = "t1"
FINGERPRINT_VECTORS = [
    ("벡터 1: <img src=\"x.png\">", '<img src="x.png">',
     "hmac-sha256:t1:ec0ffa77ed66c542cc010990fb5b9e683e4139d1e048d678a611a3e1c02426d9"),
    ("벡터 2: BOM + CRLF + CR 입력은 정규화됨", "\ufeffa\r\nb\rc",
     "hmac-sha256:t1:370c4294a90e3be38216ae318ca163fad7bbf363a40bfa970083782362ed0f69"),
    ("벡터 3: 정규화된 a\\nb\\nc는 벡터 2와 같음", "a\nb\nc",
     "hmac-sha256:t1:370c4294a90e3be38216ae318ca163fad7bbf363a40bfa970083782362ed0f69"),
]


def check(label, ok, detail=""):
    print(f"  [{'OK' if ok else 'FAIL'}] {label}" + (f" -> {detail}" if detail else ""))
    if not ok:
        FAILS.append(label)


def rows(con, sql, *args):
    return con.execute(sql, args).fetchall()


def table(con, sql, *args):
    cur = con.execute(sql, args)
    names = [d[0] for d in cur.description]
    data = cur.fetchall()
    print("    " + " | ".join(names))
    for r in data:
        print("    " + " | ".join("NULL" if v is None else str(v) for v in r))
    return data


def expect_reject(con, label, sql):
    con.execute("SAVEPOINT neg")
    try:
        con.execute(sql)
        check(label, False, "거부되지 않음")
    except sqlite3.IntegrityError as e:
        check(label, True, f"거부됨: {e}")
    finally:
        con.execute("ROLLBACK TO neg")
        con.execute("RELEASE neg")


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", help="만들 SQLite 파일 경로. 생략하면 메모리 DB")
    args = ap.parse_args()
    if args.db and os.path.exists(args.db):
        sys.exit(f"{args.db} 파일이 이미 있습니다. 다른 경로를 주세요.")

    con = sqlite3.connect(args.db or ":memory:")
    con.execute("PRAGMA foreign_keys = ON")
    print(f"SQLite {sqlite3.sqlite_version} · Python {sys.version.split()[0]} · DB {args.db or ':memory:'}")

    for name in ("schema.sql", "seed.sql"):
        with open(os.path.join(HERE, name), encoding="utf-8") as f:
            con.executescript(f.read())
        print(f"적용: {name}")
    con.commit()

    print("\n[DB-1] 검사 실행 1건과 발견 여러 건")
    data = table(con, """
        SELECT r.scan_run_id, r.status, f.finding_id, f.rule_id, f.severity, f.line_start
        FROM scan_run r JOIN finding f ON f.scan_run_id = r.scan_run_id
        WHERE r.scan_run_id = 'run_w01_ex_01' ORDER BY f.finding_id""")
    check("run_w01_ex_01에 발견 2건이 연결됨", len(data) == 2, f"{len(data)}건")

    print("\n[DB-2] 재검사는 새 실행 ID를 갖고 이전 실행을 가리킨다")
    data = table(con, """
        SELECT r.scan_run_id, r.previous_scan_run_id,
               CASE WHEN r.input_fingerprint = p.input_fingerprint THEN 'same_input' ELSE 'modified_input' END AS input_vs_previous
        FROM scan_run r JOIN scan_run p ON p.scan_run_id = r.previous_scan_run_id
        ORDER BY r.scan_run_id""")
    kinds = {r[0]: r[2] for r in data}
    check("run_w01_ex_02는 run_w01_ex_01의 수정 입력 재검사", kinds.get("run_w01_ex_02") == "modified_input")
    check("run_w01_ex_03은 run_w01_ex_01의 같은 입력 재검사", kinds.get("run_w01_ex_03") == "same_input")
    print("  재검사 비교 (run_w01_ex_02)")
    data = table(con, """
        SELECT c.outcome, c.previous_finding_id, c.finding_id,
               COALESCE(pf.rule_id, f.rule_id) AS rule_id
        FROM finding_comparison c
        LEFT JOIN finding pf ON pf.finding_id = c.previous_finding_id
        LEFT JOIN finding f  ON f.finding_id  = c.finding_id
        WHERE c.scan_run_id = 'run_w01_ex_02' ORDER BY c.comparison_id""")
    check("해결 1 · 그대로 1 · 새로 생김 1", sorted(r[0] for r in data) == ["new", "remained", "resolved"])
    bad = rows(con, """
        SELECT c.comparison_id FROM finding_comparison c
        JOIN scan_run r ON r.scan_run_id = c.scan_run_id
        LEFT JOIN finding pf ON pf.finding_id = c.previous_finding_id
        LEFT JOIN finding f  ON f.finding_id  = c.finding_id
        WHERE (c.previous_finding_id IS NOT NULL AND pf.scan_run_id <> r.previous_scan_run_id)
           OR (c.finding_id IS NOT NULL AND f.scan_run_id <> c.scan_run_id)""")
    check("비교 행이 올바른 이전 실행·현재 실행의 발견만 가리킴", not bad, f"위반 {bad}" if bad else "")
    print("  run_w01_ex_01에서 이어진 재검사 이력")
    table(con, """
        WITH RECURSIVE chain(scan_run_id, depth) AS (
            SELECT 'run_w01_ex_01', 0
            UNION ALL
            SELECT r.scan_run_id, c.depth + 1 FROM scan_run r JOIN chain c ON r.previous_scan_run_id = c.scan_run_id)
        SELECT c.depth, s.scan_run_id, s.previous_scan_run_id, s.requested_at
        FROM chain c JOIN scan_run s USING (scan_run_id) ORDER BY c.depth, s.requested_at""")

    print("\n[DB-3] 문제 없음 · 검사하지 못함 · 실패 · 진행 중도 상태로 표현됨")
    data = table(con, """
        SELECT scan_run_id, status, error_code, finding_count, executed_rule_count, skipped_rule_count,
               CASE
                 WHEN status = 'completed' AND finding_count = 0 AND executed_rule_count > 0 THEN '문제 없음'
                 WHEN status = 'completed' AND finding_count > 0 THEN '결과 있음'
                 WHEN status = 'not_applicable' THEN '검사하지 못함'
                 WHEN status = 'failed' THEN '오류'
                 WHEN status = 'running' THEN '진행 중'
               END AS display_state
        FROM scan_run_summary ORDER BY scan_run_id""")
    states = {r[0]: r[6] for r in data}
    check("run_w01_ex_04 = 문제 없음", states.get("run_w01_ex_04") == "문제 없음")
    check("run_w01_ex_05 = 검사하지 못함", states.get("run_w01_ex_05") == "검사하지 못함")
    check("run_w01_ex_06 = 오류(engine_timeout)", states.get("run_w01_ex_06") == "오류")
    check("run_w01_ex_07 = 진행 중", states.get("run_w01_ex_07") == "진행 중")
    bad = rows(con, """
        SELECT DISTINCT f.scan_run_id FROM finding f JOIN scan_run r USING (scan_run_id)
        WHERE r.status <> 'completed'""")
    check("완료가 아닌 실행에는 발견 항목이 없음 (애플리케이션 규칙)", not bad, f"위반 {bad}" if bad else "")
    bad = rows(con, """
        SELECT scan_run_id FROM scan_run_summary
        WHERE status = 'completed' AND executed_rule_count = 0""")
    check("완료 실행은 실행한 규칙이 1개 이상 (애플리케이션 규칙)", not bad, f"위반 {bad}" if bad else "")
    print("  run_w01_ex_05에서 건너뛴 규칙과 이유")
    table(con, "SELECT rule_id, outcome, skip_reason FROM scan_run_rule WHERE scan_run_id = 'run_w01_ex_05' ORDER BY rule_id")

    print("\n[DB-4] 원문 비저장(D3): 원문·코드 조각을 담을 칼럼이 없음")
    forbidden = ("code", "source", "snippet", "content", "raw", "patch", "body", "text")
    cols = []
    for (t,) in rows(con, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"):
        for c in rows(con, f"PRAGMA table_info({t})"):
            cols.append(f"{t}.{c[1]}")
    print("    " + ", ".join(cols))
    allowed = {"scan_run.error_code"}  # 오류 종류 코드값이며 사용자 코드가 아님
    hits = [c for c in cols if c not in allowed and any(w in c.split(".")[1].lower() for w in forbidden)]
    check("금지어(code/source/snippet/content/raw/patch/body/text)가 들어간 칼럼 없음 (error_code 제외)",
          not hits, str(hits) if hits else "")

    print("\n[제약] 잘못된 데이터가 거부되는지")
    base = ("INSERT INTO scan_run (scan_run_id, status, error_code, score_total, score_formula_version, "
            "previous_scan_run_id, requested_at, finished_at) VALUES ")
    expect_reject(con, "실패인데 error_code 없음", base + "('neg_1','failed',NULL,NULL,NULL,NULL,'t','t')")
    expect_reject(con, "완료인데 error_code 있음", base + "('neg_2','completed','x',NULL,NULL,NULL,'t','t')")
    expect_reject(con, "정의되지 않은 상태값", base + "('neg_3','passed',NULL,NULL,NULL,NULL,'t','t')")
    expect_reject(con, "산식 버전 없이 점수 저장(D4)", base + "('neg_4','completed',NULL,80,NULL,NULL,'t','t')")
    expect_reject(con, "자기 자신을 이전 실행으로 지정", base + "('neg_5','completed',NULL,NULL,NULL,'neg_5','t','t')")
    expect_reject(con, "없는 이전 실행을 가리킴", base + "('neg_6','completed',NULL,NULL,NULL,'run_missing','t','t')")
    expect_reject(con, "진행 중인데 종료 시각 있음", base + "('neg_7','running',NULL,NULL,NULL,NULL,'t','t')")
    expect_reject(con, "일반 SHA-256 등 HMAC 형식이 아닌 지문(Q-DB2 B)",
                  "INSERT INTO scan_run (scan_run_id, status, input_fingerprint, requested_at, finished_at) "
                  "VALUES ('neg_8','completed','sha256:" + "0" * 64 + "','t','t')")
    fnd = "INSERT INTO finding (finding_id, scan_run_id, rule_id, severity, file_path, line_start, line_end, column_start) VALUES "
    expect_reject(con, "없는 실행에 발견 추가", fnd + "('neg_f1','run_missing','SEC01','high',NULL,1,1,NULL)")
    expect_reject(con, "정의되지 않은 심각도", fnd + "('neg_f2','run_w01_ex_01','SEC01','urgent',NULL,1,1,NULL)")
    expect_reject(con, "줄 범위 역전", fnd + "('neg_f3','run_w01_ex_01','SEC01','high',NULL,9,3,NULL)")
    expect_reject(con, "줄 없이 열만 있음", fnd + "('neg_f4','run_w01_ex_01','SEC01','high',NULL,NULL,NULL,3)")
    expect_reject(con, "건너뛰었는데 이유 없음",
                  "INSERT INTO scan_run_rule (scan_run_id, rule_id, outcome, skip_reason) "
                  "VALUES ('run_w01_ex_01','U01','skipped',NULL)")
    cmp = ("INSERT INTO finding_comparison (comparison_id, scan_run_id, previous_scan_run_id, "
           "previous_finding_id, finding_id, outcome) VALUES ")
    expect_reject(con, "해결(resolved)인데 현재 발견을 가리킴",
                  cmp + "('neg_c1','run_w01_ex_02','run_w01_ex_01','fnd_w01_ex_01_a','fnd_w01_ex_02_a','resolved')")

    print("\n[DB-2 보완] 비교 행이 다른 실행의 발견을 가리키면 거부되는지 (2026-12-18 검수 요청)")
    expect_reject(con, "검수 재현: 이전·현재 발견 ID를 뒤바꿈",
                  cmp + "('neg_c2','run_w01_ex_02','run_w01_ex_01','fnd_w01_ex_02_a','fnd_w01_ex_01_a','remained')")
    expect_reject(con, "이전 발견이 이전 실행이 아닌 다른 재검사(run_03)에 속함",
                  cmp + "('neg_c3','run_w01_ex_02','run_w01_ex_01','fnd_w01_ex_03_a',NULL,'resolved')")
    expect_reject(con, "현재 발견이 현재 실행이 아닌 이전 실행에 속함",
                  cmp + "('neg_c4','run_w01_ex_02','run_w01_ex_01',NULL,'fnd_w01_ex_01_b','new')")
    expect_reject(con, "현재 발견이 다른 재검사(run_03)에 속함",
                  cmp + "('neg_c5','run_w01_ex_02','run_w01_ex_01',NULL,'fnd_w01_ex_03_a','new')")
    expect_reject(con, "비교 행의 이전 실행이 재검사의 previous_scan_run_id와 다름",
                  cmp + "('neg_c6','run_w01_ex_02','run_w01_ex_03','fnd_w01_ex_03_a',NULL,'resolved')")
    expect_reject(con, "이전 실행이 없는 첫 검사(run_04)에 비교 행 추가",
                  cmp + "('neg_c7','run_w01_ex_04','run_w01_ex_01','fnd_w01_ex_01_a',NULL,'resolved')")
    expect_reject(con, "같은 이전 발견을 한 재검사에서 두 번 짝지음",
                  cmp + "('neg_c8','run_w01_ex_02','run_w01_ex_01','fnd_w01_ex_01_a',NULL,'resolved')")
    expect_reject(con, "같은 현재 발견을 한 재검사에서 두 번 짝지음",
                  cmp + "('neg_c9','run_w01_ex_02','run_w01_ex_01',NULL,'fnd_w01_ex_02_b','new')")
    con.execute("SAVEPOINT pos")
    con.execute(fnd + "('fnd_pos_1','run_w01_ex_02','U01','medium',NULL,20,20,5)")
    con.execute(cmp + "('cmp_pos_1','run_w01_ex_02','run_w01_ex_01',NULL,'fnd_pos_1','new')")
    check("올바른 실행의 발견을 가리키는 비교 행은 저장됨", True)
    con.execute("ROLLBACK TO pos")
    con.execute("RELEASE pos")

    print("\n[지문] HMAC-SHA256 지문 계약안의 시험 벡터 (data-contract.md 10절)")
    for label, code, want in FINGERPRINT_VECTORS:
        got = fingerprint(TEST_KEY, TEST_KEY_ID, code)
        check(label, got == want, got)
    same = fingerprint(TEST_KEY, TEST_KEY_ID, "a\r\nb") == fingerprint(TEST_KEY, TEST_KEY_ID, "a\nb")
    check("줄바꿈만 다른 입력(CRLF/LF)은 같은 지문", same)
    other = fingerprint(b"another-test-key", TEST_KEY_ID, "a\nb") != fingerprint(TEST_KEY, TEST_KEY_ID, "a\nb")
    check("키가 다르면 같은 입력도 다른 지문", other)

    print("\n[삭제] 삭제 연쇄(D6 대비): 실행 하나를 지우면 하위 기록도 함께 지워짐")
    con.execute("SAVEPOINT del")
    con.execute("DELETE FROM finding_comparison WHERE scan_run_id IN ('run_w01_ex_02','run_w01_ex_03')")
    con.execute("DELETE FROM scan_run WHERE scan_run_id IN ('run_w01_ex_02','run_w01_ex_03')")
    left = rows(con, """
        SELECT (SELECT COUNT(*) FROM finding WHERE scan_run_id IN ('run_w01_ex_02','run_w01_ex_03')),
               (SELECT COUNT(*) FROM scan_run_rule WHERE scan_run_id IN ('run_w01_ex_02','run_w01_ex_03'))""")[0]
    check("재검사 실행 2건 삭제 후 남은 발견·규칙 기록 0건", left == (0, 0), f"발견 {left[0]} · 규칙 {left[1]}")
    con.execute("ROLLBACK TO del")
    con.execute("RELEASE del")
    total = rows(con, "SELECT COUNT(*) FROM scan_run")[0][0]
    check("시험 후 되돌려 예시 실행 7건 유지", total == 7, f"{total}건")

    con.close()
    print(f"\n결과: 실패 {len(FAILS)}건" + (f" - {FAILS}" if FAILS else " · 모든 확인 통과"))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
