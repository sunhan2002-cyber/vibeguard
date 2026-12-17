-- VibeGuard W01-DB-01 · 검사 기록 데이터 계약 스키마 초안
-- 작성: 민우(DB) · 2026-12-17
--
-- 이 파일은 1주차 데이터 계약을 실제로 생성·조회해 보기 위한 초안이다.
-- 제품 DB 기술은 아직 정해지지 않았다. 검증은 Python 표준 라이브러리의 SQLite로 한다.
-- 다른 DB로 옮기기 쉽도록 SQLite 전용 문법(트리거, JSON 함수 등)은 쓰지 않았다.
--
-- D3(확정): 원본 코드는 영구 저장하지 않는다. 그래서 이 스키마에는 원문·코드 조각·수정 코드를
--           담는 칼럼이 하나도 없다. 새 칼럼을 추가할 때도 이 원칙을 지킨다.
-- D6(미결정): 보관 기간과 삭제 방식은 정해지지 않았다. 그래서 보관 기한 칼럼은 두지 않았다.
--           삭제가 실행 단위로 이뤄질 수 있게 하위 테이블은 ON DELETE CASCADE로 묶었다.

-- 검사 대상: 사용자가 이름을 붙인 파일 또는 프로젝트.
-- product-scope.md의 target_id. 단발 검사에서도 필요한지는 협의 중이라 scan_run에서는 비워 둘 수 있다.
CREATE TABLE scan_target (
    target_id       VARCHAR(64)  NOT NULL PRIMARY KEY,
    label           VARCHAR(200),                       -- 화면에 보일 이름(예: 파일명). 원문 아님
    created_at      VARCHAR(32)  NOT NULL               -- ISO 8601 UTC, 예: 2026-12-17T07:00:00Z
);

-- 검사 실행: 검사 요청 1회 = 1행. 재검사는 새 행이다.
CREATE TABLE scan_run (
    scan_run_id           VARCHAR(64)  NOT NULL PRIMARY KEY,   -- 백엔드가 만든 값을 그대로 저장
    target_id             VARCHAR(64)  REFERENCES scan_target(target_id),
    previous_scan_run_id  VARCHAR(64)  REFERENCES scan_run(scan_run_id),
    status                VARCHAR(20)  NOT NULL,
    error_code            VARCHAR(50),                         -- status가 failed일 때만
    input_format          VARCHAR(30),                         -- 판별한 입력 형식(D2). 모르면 unknown
    input_ext             VARCHAR(20),                         -- 사용자가 준 확장자. 거부 기준이 아님(D2)
    input_size_bytes      INTEGER,
    input_line_count      INTEGER,
    input_fingerprint     VARCHAR(80),                         -- 같은 입력 판별용 지문. 저장 여부는 질문 Q-DB2
    engine_version        VARCHAR(30),
    ruleset_version       VARCHAR(30),
    score_total           INTEGER,                             -- D4 산식 확정 전에는 비워 둔다
    score_formula_version VARCHAR(30),
    requested_at          VARCHAR(32)  NOT NULL,
    finished_at           VARCHAR(32),
    CONSTRAINT ck_run_status CHECK (status IN ('running', 'completed', 'not_applicable', 'failed')),
    CONSTRAINT ck_run_error  CHECK ((status = 'failed') = (error_code IS NOT NULL)),
    CONSTRAINT ck_run_finish CHECK ((status = 'running') = (finished_at IS NULL)),
    CONSTRAINT ck_run_prev   CHECK (previous_scan_run_id IS NULL OR previous_scan_run_id <> scan_run_id),
    CONSTRAINT ck_run_score  CHECK (score_total IS NULL OR score_formula_version IS NOT NULL),
    CONSTRAINT ck_run_size   CHECK (input_size_bytes IS NULL OR input_size_bytes >= 0),
    CONSTRAINT ck_run_lines  CHECK (input_line_count IS NULL OR input_line_count >= 0)
);

CREATE INDEX ix_scan_run_target   ON scan_run (target_id, requested_at);
CREATE INDEX ix_scan_run_previous ON scan_run (previous_scan_run_id);

-- 실행별 규칙 적용 기록(D2): 어떤 규칙을 실행했고, 어떤 규칙을 왜 건너뛰었는지.
CREATE TABLE scan_run_rule (
    scan_run_id   VARCHAR(64)  NOT NULL REFERENCES scan_run(scan_run_id) ON DELETE CASCADE,
    rule_id       VARCHAR(30)  NOT NULL,
    outcome       VARCHAR(20)  NOT NULL,
    skip_reason   VARCHAR(50),                              -- outcome이 skipped일 때만
    PRIMARY KEY (scan_run_id, rule_id),
    CONSTRAINT ck_rule_outcome CHECK (outcome IN ('executed', 'skipped', 'error')),
    CONSTRAINT ck_rule_reason  CHECK ((outcome = 'skipped') = (skip_reason IS NOT NULL))
);

-- 발견 항목: 실행 1건에 0건 이상. 설명·권장 조치 문구는 rule_id와 scan_run.ruleset_version으로 다시 찾는다.
CREATE TABLE finding (
    finding_id    VARCHAR(64)  NOT NULL PRIMARY KEY,        -- 백엔드가 만든 값을 그대로 저장
    scan_run_id   VARCHAR(64)  NOT NULL REFERENCES scan_run(scan_run_id) ON DELETE CASCADE,
    rule_id       VARCHAR(30)  NOT NULL,
    severity      VARCHAR(10)  NOT NULL,
    file_path     VARCHAR(300),                             -- 다중 파일 입력 대비. 단일 입력이면 비움
    line_start    INTEGER,                                  -- 위치를 알 수 없으면 비움
    line_end      INTEGER,
    CONSTRAINT ck_finding_sev   CHECK (severity IN ('critical', 'high', 'medium', 'low')),
    CONSTRAINT ck_finding_line  CHECK (line_start IS NULL OR line_start >= 1),
    CONSTRAINT ck_finding_range CHECK (line_end IS NULL OR (line_start IS NOT NULL AND line_end >= line_start))
);

CREATE INDEX ix_finding_run ON finding (scan_run_id);

-- 재검사 비교: 재검사 실행에서 이전 실행의 발견 항목과 짝을 지은 결과.
-- resolved = 이전에만 있음, remained = 양쪽에 있음, new = 재검사에만 있음.
-- 목업의 '사라짐'(버튼·입력칸 소실)은 QA 질문 Q2가 정해질 때까지 넣지 않는다.
CREATE TABLE finding_comparison (
    comparison_id        VARCHAR(64)  NOT NULL PRIMARY KEY,
    scan_run_id          VARCHAR(64)  NOT NULL REFERENCES scan_run(scan_run_id) ON DELETE CASCADE,
    previous_finding_id  VARCHAR(64)  REFERENCES finding(finding_id) ON DELETE CASCADE,
    finding_id           VARCHAR(64)  REFERENCES finding(finding_id) ON DELETE CASCADE,
    outcome              VARCHAR(10)  NOT NULL,
    CONSTRAINT ck_cmp_outcome CHECK (outcome IN ('resolved', 'remained', 'new')),
    CONSTRAINT ck_cmp_shape CHECK (
        (outcome = 'resolved' AND previous_finding_id IS NOT NULL AND finding_id IS NULL) OR
        (outcome = 'remained' AND previous_finding_id IS NOT NULL AND finding_id IS NOT NULL) OR
        (outcome = 'new'      AND previous_finding_id IS NULL     AND finding_id IS NOT NULL)
    )
);

CREATE INDEX ix_cmp_run ON finding_comparison (scan_run_id);

-- 검사 이력 화면(태환)이 쓸 최소 요약.
CREATE VIEW scan_run_summary AS
SELECT
    r.scan_run_id,
    r.target_id,
    r.previous_scan_run_id,
    r.status,
    r.error_code,
    r.input_format,
    r.ruleset_version,
    r.requested_at,
    r.finished_at,
    r.score_total,
    r.score_formula_version,
    (SELECT COUNT(*) FROM finding f WHERE f.scan_run_id = r.scan_run_id) AS finding_count,
    (SELECT COUNT(*) FROM scan_run_rule x WHERE x.scan_run_id = r.scan_run_id AND x.outcome = 'executed') AS executed_rule_count,
    (SELECT COUNT(*) FROM scan_run_rule x WHERE x.scan_run_id = r.scan_run_id AND x.outcome = 'skipped')  AS skipped_rule_count
FROM scan_run r;
