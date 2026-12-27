-- VibeGuard 검사 기록 스키마 · W02-DB-01 · 민우(DB)
--
-- 1주차 초안(docs/week-01/db/schema.sql)을 이어받아 진행 상태, 부분 실패, 화면 근거, 핵심 기능 목록,
-- 수정안, 전달 산출물을 더했다. 1주차 DB는 제품에 쓰인 적이 없어 옮길 데이터가 없다.
--
-- D3: 원본 코드, 코드 조각, 수정 코드, 변경점(diff), 화면 이미지, ZIP/PDF 내용을 담는 칼럼을 두지 않는다.
-- 시각은 모두 UTC ISO 8601 문자열이다(예: 2026-12-27T07:00:00.000Z). 문자열 비교가 시간 순서와 같다.

CREATE TABLE scan_target (
    target_id   VARCHAR(64)  NOT NULL PRIMARY KEY,
    label       VARCHAR(200),
    created_at  VARCHAR(32)  NOT NULL
);

-- 검사 실행. 재검사와 재시도는 모두 새 행이며, 끝난 행은 바뀌지 않는다.
--   previous_scan_run_id : 수정 전 실행 (재검사)
--   retry_of_scan_run_id : 실패하거나 일부만 끝난 실행 (같은 코드로 다시 시도)
CREATE TABLE scan_run (
    scan_run_id           VARCHAR(64)  NOT NULL PRIMARY KEY,
    target_id             VARCHAR(64)  REFERENCES scan_target (target_id),
    previous_scan_run_id  VARCHAR(64)  REFERENCES scan_run (scan_run_id),
    retry_of_scan_run_id  VARCHAR(64)  REFERENCES scan_run (scan_run_id),
    status                VARCHAR(20)  NOT NULL,
    error_code            VARCHAR(50),
    input_format          VARCHAR(30),
    input_ext             VARCHAR(20),
    input_size_bytes      INTEGER      NOT NULL,
    input_line_count      INTEGER      NOT NULL,
    input_fingerprint     VARCHAR(100) NOT NULL,
    engine_version        VARCHAR(30),
    ruleset_version       VARCHAR(30),
    score_total           INTEGER,
    score_formula_version VARCHAR(30),
    requested_at          VARCHAR(32)  NOT NULL,
    finished_at           VARCHAR(32),
    CONSTRAINT ck_run_status CHECK (status IN ('pending', 'running', 'completed', 'partial', 'failed')),
    CONSTRAINT ck_run_error  CHECK ((status = 'failed') = (error_code IS NOT NULL)),
    CONSTRAINT ck_run_finish CHECK ((status IN ('pending', 'running')) = (finished_at IS NULL)),
    CONSTRAINT ck_run_prev   CHECK (previous_scan_run_id IS NULL OR previous_scan_run_id <> scan_run_id),
    CONSTRAINT ck_run_retry  CHECK (retry_of_scan_run_id IS NULL OR retry_of_scan_run_id <> scan_run_id),
    CONSTRAINT ck_run_score  CHECK (score_total IS NULL OR score_formula_version IS NOT NULL),
    CONSTRAINT ck_run_size   CHECK (input_size_bytes >= 0 AND input_line_count >= 0),
    CONSTRAINT ck_run_fp     CHECK (input_fingerprint LIKE 'hmac-sha256:%'),
    CONSTRAINT uq_run_prev   UNIQUE (scan_run_id, previous_scan_run_id)
);
CREATE INDEX ix_run_previous    ON scan_run (previous_scan_run_id);
CREATE INDEX ix_run_retry       ON scan_run (retry_of_scan_run_id);
CREATE INDEX ix_run_fingerprint ON scan_run (input_fingerprint);

-- 실행을 이루는 구간. 기본 규칙 1개, AI 분석 구간 여러 개, 화면 미리보기 1개. 어디가 실패했는지 여기서 안다.
CREATE TABLE scan_part (
    scan_run_id  VARCHAR(64)  NOT NULL REFERENCES scan_run (scan_run_id) ON DELETE CASCADE,
    kind         VARCHAR(10)  NOT NULL,
    part_no      INTEGER      NOT NULL,
    status       VARCHAR(10)  NOT NULL,
    reason       VARCHAR(50),
    line_start   INTEGER,
    line_end     INTEGER,
    attempts     INTEGER      NOT NULL,
    PRIMARY KEY (scan_run_id, kind, part_no),
    CONSTRAINT ck_part_kind   CHECK (kind IN ('rules', 'ai', 'preview')),
    CONSTRAINT ck_part_no     CHECK (part_no >= 1 AND attempts >= 1),
    CONSTRAINT ck_part_status CHECK (status IN ('succeeded', 'failed', 'skipped')),
    CONSTRAINT ck_part_reason CHECK (status = 'succeeded' OR reason IS NOT NULL),
    CONSTRAINT ck_part_lines  CHECK ((line_start IS NULL) = (line_end IS NULL)
                                     AND (line_start IS NULL OR (line_start >= 1 AND line_end >= line_start)))
);

CREATE TABLE scan_run_rule (
    scan_run_id  VARCHAR(64)  NOT NULL REFERENCES scan_run (scan_run_id) ON DELETE CASCADE,
    rule_id      VARCHAR(30)  NOT NULL,
    outcome      VARCHAR(20)  NOT NULL,
    skip_reason  VARCHAR(200),
    PRIMARY KEY (scan_run_id, rule_id),
    CONSTRAINT ck_rule_outcome CHECK (outcome IN ('executed', 'skipped', 'error')),
    CONSTRAINT ck_rule_reason  CHECK ((outcome = 'skipped') = (skip_reason IS NOT NULL))
);

-- 발견 항목. 설명 문구는 저장하지 않는다.
CREATE TABLE finding (
    finding_id    VARCHAR(64)  NOT NULL PRIMARY KEY,
    scan_run_id   VARCHAR(64)  NOT NULL REFERENCES scan_run (scan_run_id) ON DELETE CASCADE,
    rule_id       VARCHAR(30)  NOT NULL,
    source        VARCHAR(10)  NOT NULL,
    severity      VARCHAR(10)  NOT NULL,
    file_path     VARCHAR(300),
    line_start    INTEGER,
    line_end      INTEGER,
    column_start  INTEGER,
    CONSTRAINT ck_finding_source CHECK (source IN ('rule', 'ai', 'browser')),
    CONSTRAINT ck_finding_sev    CHECK (severity IN ('critical', 'high', 'medium', 'low')),
    CONSTRAINT ck_finding_line   CHECK (line_start IS NULL OR line_start >= 1),
    CONSTRAINT ck_finding_range  CHECK (line_end IS NULL OR (line_start IS NOT NULL AND line_end >= line_start)),
    CONSTRAINT ck_finding_col    CHECK (column_start IS NULL OR (line_start IS NOT NULL AND column_start >= 1)),
    CONSTRAINT uq_finding_run    UNIQUE (finding_id, scan_run_id)
);
CREATE INDEX ix_finding_run ON finding (scan_run_id);

-- 화면 미리보기의 조건. 이미지 자체는 저장하지 않는다.
CREATE TABLE scan_preview (
    scan_run_id      VARCHAR(64)  NOT NULL PRIMARY KEY REFERENCES scan_run (scan_run_id) ON DELETE CASCADE,
    status           VARCHAR(10)  NOT NULL,
    reason           VARCHAR(50),
    image_width      INTEGER,
    image_height     INTEGER,
    viewport_width   INTEGER,
    viewport_height  INTEGER,
    pixel_ratio      REAL,
    CONSTRAINT ck_preview_status CHECK (status IN ('ready', 'failed')),
    CONSTRAINT ck_preview_shape  CHECK (
        (status = 'ready'  AND reason IS NULL AND image_width > 0 AND image_height > 0
                           AND viewport_width > 0 AND viewport_height > 0 AND pixel_ratio > 0) OR
        (status = 'failed' AND reason IS NOT NULL AND image_width IS NULL AND image_height IS NULL)
    )
);

-- 발견 항목의 화면 위치. 이미지 왼쪽 위 기준 픽셀이다. 위치를 모르면 unavailable과 이유만 남긴다.
CREATE TABLE finding_marker (
    finding_id   VARCHAR(64)  NOT NULL PRIMARY KEY,
    scan_run_id  VARCHAR(64)  NOT NULL REFERENCES scan_preview (scan_run_id) ON DELETE CASCADE,
    evidence     VARCHAR(12)  NOT NULL,
    reason       VARCHAR(50),
    x            INTEGER,
    y            INTEGER,
    rect_x       INTEGER,
    rect_y       INTEGER,
    rect_width   INTEGER,
    rect_height  INTEGER,
    CONSTRAINT ck_marker_evidence CHECK (evidence IN ('observed', 'inferred', 'unavailable')),
    CONSTRAINT ck_marker_shape CHECK (
        (evidence = 'unavailable' AND reason IS NOT NULL AND x IS NULL AND y IS NULL) OR
        (evidence <> 'unavailable' AND x IS NOT NULL AND y IS NOT NULL AND x >= 0 AND y >= 0)
    ),
    CONSTRAINT fk_marker_finding FOREIGN KEY (finding_id, scan_run_id)
        REFERENCES finding (finding_id, scan_run_id) ON DELETE CASCADE
);

-- 핵심 기능 목록. 버전 1은 자동 관측, 사용자가 저장할 때마다 새 버전이 생기고 이전 버전은 그대로 남는다.
CREATE TABLE feature_list (
    scan_run_id  VARCHAR(64)  NOT NULL REFERENCES scan_run (scan_run_id) ON DELETE CASCADE,
    version      INTEGER      NOT NULL,
    created_at   VARCHAR(32)  NOT NULL,
    PRIMARY KEY (scan_run_id, version),
    CONSTRAINT ck_list_version CHECK (version >= 1)
);

CREATE TABLE feature_list_item (
    scan_run_id   VARCHAR(64)  NOT NULL,
    version       INTEGER      NOT NULL,
    feature_id    VARCHAR(300) NOT NULL,
    position      INTEGER      NOT NULL,
    type          VARCHAR(10)  NOT NULL,
    label         VARCHAR(160) NOT NULL,
    source        VARCHAR(10)  NOT NULL,
    modified      INTEGER      NOT NULL,
    excluded      INTEGER      NOT NULL,
    check_status  VARCHAR(12),
    check_reason  VARCHAR(50),
    PRIMARY KEY (scan_run_id, version, feature_id),
    CONSTRAINT ck_item_type   CHECK (type IN ('button', 'screen', 'route', 'input')),
    CONSTRAINT ck_item_source CHECK (source IN ('observed', 'user')),
    CONSTRAINT ck_item_flags  CHECK (modified IN (0, 1) AND excluded IN (0, 1)),
    -- 사용자가 적은 기능은 관측한 적이 없으므로 확인 상태를 가질 수 없다.
    CONSTRAINT ck_item_check  CHECK (
        (source = 'user' AND check_status IS NULL AND check_reason IS NULL) OR
        (source = 'observed' AND check_status IN ('verified', 'unverified', 'skipped'))
    ),
    CONSTRAINT fk_item_list FOREIGN KEY (scan_run_id, version)
        REFERENCES feature_list (scan_run_id, version) ON DELETE CASCADE
);

-- 수정안. 수정 코드와 변경점은 저장하지 않고 수정 코드의 지문만 남긴다.
CREATE TABLE correction (
    proposal_id          VARCHAR(64)  NOT NULL PRIMARY KEY,
    scan_run_id          VARCHAR(64)  NOT NULL REFERENCES scan_run (scan_run_id) ON DELETE CASCADE,
    status               VARCHAR(10)  NOT NULL,
    result_fingerprint   VARCHAR(100) NOT NULL,
    recheck_scan_run_id  VARCHAR(64),
    created_at           VARCHAR(32)  NOT NULL,
    decided_at           VARCHAR(32),
    CONSTRAINT ck_correction_status CHECK (status IN ('proposed', 'applied', 'rejected')),
    CONSTRAINT ck_correction_time   CHECK ((status = 'proposed') = (decided_at IS NULL)),
    CONSTRAINT ck_correction_fp     CHECK (result_fingerprint LIKE 'hmac-sha256:%'),
    CONSTRAINT uq_correction_run    UNIQUE (proposal_id, scan_run_id),
    -- 연결한 재검사는 이 실행을 이전 실행으로 가리키는 실행이어야 한다.
    CONSTRAINT fk_correction_recheck FOREIGN KEY (recheck_scan_run_id, scan_run_id)
        REFERENCES scan_run (scan_run_id, previous_scan_run_id)
);
-- 한 실행에서 적용한 수정안은 하나뿐이다.
CREATE UNIQUE INDEX uq_correction_applied ON correction (scan_run_id) WHERE status = 'applied';

CREATE TABLE correction_finding (
    proposal_id  VARCHAR(64)  NOT NULL,
    finding_id   VARCHAR(64)  NOT NULL,
    scan_run_id  VARCHAR(64)  NOT NULL,
    PRIMARY KEY (proposal_id, finding_id),
    CONSTRAINT fk_cf_correction FOREIGN KEY (proposal_id, scan_run_id)
        REFERENCES correction (proposal_id, scan_run_id) ON DELETE CASCADE,
    CONSTRAINT fk_cf_finding FOREIGN KEY (finding_id, scan_run_id)
        REFERENCES finding (finding_id, scan_run_id) ON DELETE CASCADE
);

-- 재검사 1회의 기능 비교. 어느 버전의 기능 목록으로 비교했는지 함께 남긴다.
CREATE TABLE feature_check (
    scan_run_id           VARCHAR(64)  NOT NULL PRIMARY KEY,
    previous_scan_run_id  VARCHAR(64)  NOT NULL,
    list_version          INTEGER      NOT NULL,
    performed             INTEGER      NOT NULL,
    reason                VARCHAR(50),
    CONSTRAINT ck_check_performed CHECK (performed IN (0, 1) AND (performed = 0) = (reason IS NOT NULL)),
    CONSTRAINT uq_check UNIQUE (scan_run_id, previous_scan_run_id, list_version),
    CONSTRAINT fk_check_pair FOREIGN KEY (scan_run_id, previous_scan_run_id)
        REFERENCES scan_run (scan_run_id, previous_scan_run_id) ON DELETE CASCADE,
    CONSTRAINT fk_check_list FOREIGN KEY (previous_scan_run_id, list_version)
        REFERENCES feature_list (scan_run_id, version)
);

CREATE TABLE feature_comparison (
    scan_run_id           VARCHAR(64)  NOT NULL,
    previous_scan_run_id  VARCHAR(64)  NOT NULL,
    list_version          INTEGER      NOT NULL,
    feature_id            VARCHAR(300) NOT NULL,
    status                VARCHAR(10)  NOT NULL,
    reason                VARCHAR(50),
    PRIMARY KEY (scan_run_id, feature_id),
    CONSTRAINT ck_fc_status CHECK (status IN ('retained', 'changed', 'removed', 'unknown')),
    CONSTRAINT ck_fc_reason CHECK (status <> 'unknown' OR reason IS NOT NULL),
    CONSTRAINT fk_fc_check FOREIGN KEY (scan_run_id, previous_scan_run_id, list_version)
        REFERENCES feature_check (scan_run_id, previous_scan_run_id, list_version) ON DELETE CASCADE,
    CONSTRAINT fk_fc_item FOREIGN KEY (previous_scan_run_id, list_version, feature_id)
        REFERENCES feature_list_item (scan_run_id, version, feature_id)
);

-- 재검사의 문제 비교. unknown은 재검사에서 그 규칙을 실행하지 못해 해결 여부를 모르는 경우다.
CREATE TABLE finding_comparison (
    comparison_id         INTEGER      NOT NULL PRIMARY KEY,
    scan_run_id           VARCHAR(64)  NOT NULL,
    previous_scan_run_id  VARCHAR(64)  NOT NULL,
    previous_finding_id   VARCHAR(64),
    finding_id            VARCHAR(64),
    outcome               VARCHAR(10)  NOT NULL,
    CONSTRAINT ck_cmp_shape CHECK (
        (outcome IN ('resolved', 'unknown') AND previous_finding_id IS NOT NULL AND finding_id IS NULL) OR
        (outcome = 'remained' AND previous_finding_id IS NOT NULL AND finding_id IS NOT NULL) OR
        (outcome = 'new'      AND previous_finding_id IS NULL     AND finding_id IS NOT NULL)
    ),
    CONSTRAINT fk_cmp_run_prev FOREIGN KEY (scan_run_id, previous_scan_run_id)
        REFERENCES scan_run (scan_run_id, previous_scan_run_id) ON DELETE CASCADE,
    CONSTRAINT fk_cmp_prev_fnd FOREIGN KEY (previous_finding_id, previous_scan_run_id)
        REFERENCES finding (finding_id, scan_run_id) ON DELETE CASCADE,
    CONSTRAINT fk_cmp_cur_fnd  FOREIGN KEY (finding_id, scan_run_id)
        REFERENCES finding (finding_id, scan_run_id) ON DELETE CASCADE,
    CONSTRAINT uq_cmp_prev UNIQUE (scan_run_id, previous_finding_id),
    CONSTRAINT uq_cmp_cur  UNIQUE (scan_run_id, finding_id)
);

-- 전달 산출물(ZIP, PDF, GitHub PR)의 상태. 파일 내용과 경로는 저장하지 않는다. 파일 이름은 artifact_id로 정한다.
CREATE TABLE artifact (
    artifact_id        VARCHAR(64)  NOT NULL PRIMARY KEY,
    scan_run_id        VARCHAR(64)  NOT NULL REFERENCES scan_run (scan_run_id),
    proposal_id        VARCHAR(64),
    type               VARCHAR(5)   NOT NULL,
    status             VARCHAR(10)  NOT NULL,
    error_code         VARCHAR(50),
    byte_size          INTEGER,
    pr_url             VARCHAR(300),
    user_confirmed_at  VARCHAR(32),
    created_at         VARCHAR(32)  NOT NULL,
    finished_at        VARCHAR(32),
    expires_at         VARCHAR(32),
    file_deleted_at    VARCHAR(32),
    CONSTRAINT ck_art_type    CHECK (type IN ('zip', 'pdf', 'pr')),
    CONSTRAINT ck_art_status  CHECK (status IN ('pending', 'running', 'ready', 'failed', 'expired')),
    CONSTRAINT ck_art_error   CHECK ((status = 'failed') = (error_code IS NOT NULL)),
    CONSTRAINT ck_art_finish  CHECK ((status IN ('pending', 'running')) = (finished_at IS NULL)),
    -- 수정 코드가 들어가는 ZIP과 PR은 어떤 수정안인지, PR은 사용자가 언제 확인했는지 반드시 남긴다(D5).
    CONSTRAINT ck_art_proposal CHECK ((type = 'pdf') = (proposal_id IS NULL)),
    CONSTRAINT ck_art_confirm  CHECK ((type = 'pr') = (user_confirmed_at IS NOT NULL)),
    CONSTRAINT ck_art_ready CHECK (status NOT IN ('ready', 'expired') OR
        (type = 'pr'  AND status = 'ready' AND pr_url IS NOT NULL AND expires_at IS NULL) OR
        (type <> 'pr' AND pr_url IS NULL AND byte_size > 0 AND expires_at IS NOT NULL)),
    CONSTRAINT fk_art_proposal FOREIGN KEY (proposal_id, scan_run_id)
        REFERENCES correction (proposal_id, scan_run_id)
);
CREATE INDEX ix_artifact_run    ON artifact (scan_run_id);
CREATE INDEX ix_artifact_expiry ON artifact (status, expires_at);
