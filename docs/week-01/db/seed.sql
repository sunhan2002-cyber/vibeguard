-- VibeGuard W01-DB-01 · 고정 예시 데이터
--
-- 모든 값은 합성 예시다. 실제 진단 결과가 아니고, 백엔드가 실제로 만든 ID도 아니다.
-- rule_id는 목업의 규칙 ID를 빌려 썼다. 제품 규칙 ID와의 대응은 아직 정해지지 않았다.
-- input_fingerprint는 형식(hmac-sha256:<키 ID>:<64자리 16진수>)을 보여 주는 자리표시 값이다. 실제 지문이 아니다.
-- 실제 지문으로 취급하지 않는다(팀장 Q-DB2 답변).
-- QA(기훈)는 아래 ID를 DB 테스트의 고정 기준으로 쓸 수 있다.

INSERT INTO scan_target (target_id, label, created_at) VALUES
    ('tgt_w01_ex_signup', 'signup-example.html', '2026-12-17T07:00:00Z');

-- run_w01_ex_01 · 첫 검사 · 완료 · 발견 2건 (DB-1)
INSERT INTO scan_run (scan_run_id, target_id, previous_scan_run_id, status, error_code,
    input_format, input_ext, input_size_bytes, input_line_count, input_fingerprint,
    engine_version, ruleset_version, score_total, score_formula_version, requested_at, finished_at)
VALUES ('run_w01_ex_01', 'tgt_w01_ex_signup', NULL, 'completed', NULL,
    'html', 'html', 812, 30, 'hmac-sha256:k0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'w01-draft', 'mockup-rules-0', NULL, NULL, '2026-12-17T07:00:00Z', '2026-12-17T07:00:01Z');

INSERT INTO scan_run_rule (scan_run_id, rule_id, outcome, skip_reason) VALUES
    ('run_w01_ex_01', 'SEC01', 'executed', NULL),
    ('run_w01_ex_01', 'SEC03', 'executed', NULL),
    ('run_w01_ex_01', 'A01',   'executed', NULL),
    ('run_w01_ex_01', 'A02',   'executed', NULL);

INSERT INTO finding (finding_id, scan_run_id, rule_id, severity, file_path, line_start, line_end) VALUES
    ('fnd_w01_ex_01_a', 'run_w01_ex_01', 'SEC01', 'critical', NULL, 15, 15),
    ('fnd_w01_ex_01_b', 'run_w01_ex_01', 'A01',   'high',     NULL,  9,  9);

-- run_w01_ex_02 · 수정한 입력의 재검사 · 해결 1, 그대로 1, 새로 생김 1 (DB-2)
INSERT INTO scan_run (scan_run_id, target_id, previous_scan_run_id, status, error_code,
    input_format, input_ext, input_size_bytes, input_line_count, input_fingerprint,
    engine_version, ruleset_version, score_total, score_formula_version, requested_at, finished_at)
VALUES ('run_w01_ex_02', 'tgt_w01_ex_signup', 'run_w01_ex_01', 'completed', NULL,
    'html', 'html', 790, 29, 'hmac-sha256:k0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    'w01-draft', 'mockup-rules-0', NULL, NULL, '2026-12-17T07:10:00Z', '2026-12-17T07:10:01Z');

INSERT INTO scan_run_rule (scan_run_id, rule_id, outcome, skip_reason) VALUES
    ('run_w01_ex_02', 'SEC01', 'executed', NULL),
    ('run_w01_ex_02', 'SEC03', 'executed', NULL),
    ('run_w01_ex_02', 'A01',   'executed', NULL),
    ('run_w01_ex_02', 'A02',   'executed', NULL);

INSERT INTO finding (finding_id, scan_run_id, rule_id, severity, file_path, line_start, line_end) VALUES
    ('fnd_w01_ex_02_a', 'run_w01_ex_02', 'A01',   'high', NULL,  9,  9),
    ('fnd_w01_ex_02_b', 'run_w01_ex_02', 'SEC03', 'high', NULL, 18, 18);

INSERT INTO finding_comparison (comparison_id, scan_run_id, previous_scan_run_id, previous_finding_id, finding_id, outcome) VALUES
    ('cmp_w01_ex_02_1', 'run_w01_ex_02', 'run_w01_ex_01', 'fnd_w01_ex_01_a', NULL,              'resolved'),
    ('cmp_w01_ex_02_2', 'run_w01_ex_02', 'run_w01_ex_01', 'fnd_w01_ex_01_b', 'fnd_w01_ex_02_a', 'remained'),
    ('cmp_w01_ex_02_3', 'run_w01_ex_02', 'run_w01_ex_01', NULL,              'fnd_w01_ex_02_b', 'new');

-- run_w01_ex_03 · 같은 입력의 재검사 · 이전과 같은 지문, 같은 발견 (DB-2)
INSERT INTO scan_run (scan_run_id, target_id, previous_scan_run_id, status, error_code,
    input_format, input_ext, input_size_bytes, input_line_count, input_fingerprint,
    engine_version, ruleset_version, score_total, score_formula_version, requested_at, finished_at)
VALUES ('run_w01_ex_03', 'tgt_w01_ex_signup', 'run_w01_ex_01', 'completed', NULL,
    'html', 'html', 812, 30, 'hmac-sha256:k0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'w01-draft', 'mockup-rules-0', NULL, NULL, '2026-12-17T07:20:00Z', '2026-12-17T07:20:01Z');

INSERT INTO scan_run_rule (scan_run_id, rule_id, outcome, skip_reason) VALUES
    ('run_w01_ex_03', 'SEC01', 'executed', NULL),
    ('run_w01_ex_03', 'SEC03', 'executed', NULL),
    ('run_w01_ex_03', 'A01',   'executed', NULL),
    ('run_w01_ex_03', 'A02',   'executed', NULL);

INSERT INTO finding (finding_id, scan_run_id, rule_id, severity, file_path, line_start, line_end) VALUES
    ('fnd_w01_ex_03_a', 'run_w01_ex_03', 'SEC01', 'critical', NULL, 15, 15),
    ('fnd_w01_ex_03_b', 'run_w01_ex_03', 'A01',   'high',     NULL,  9,  9);

INSERT INTO finding_comparison (comparison_id, scan_run_id, previous_scan_run_id, previous_finding_id, finding_id, outcome) VALUES
    ('cmp_w01_ex_03_1', 'run_w01_ex_03', 'run_w01_ex_01', 'fnd_w01_ex_01_a', 'fnd_w01_ex_03_a', 'remained'),
    ('cmp_w01_ex_03_2', 'run_w01_ex_03', 'run_w01_ex_01', 'fnd_w01_ex_01_b', 'fnd_w01_ex_03_b', 'remained');

-- run_w01_ex_04 · 문제 없음 · 규칙은 실행했고 발견 0건 · 대상 없이 단발 검사 (DB-3)
INSERT INTO scan_run (scan_run_id, target_id, previous_scan_run_id, status, error_code,
    input_format, input_ext, input_size_bytes, input_line_count, input_fingerprint,
    engine_version, ruleset_version, score_total, score_formula_version, requested_at, finished_at)
VALUES ('run_w01_ex_04', NULL, NULL, 'completed', NULL,
    'html', 'html', 640, 27, 'hmac-sha256:k0:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    'w01-draft', 'mockup-rules-0', NULL, NULL, '2026-12-17T07:30:00Z', '2026-12-17T07:30:01Z');

INSERT INTO scan_run_rule (scan_run_id, rule_id, outcome, skip_reason) VALUES
    ('run_w01_ex_04', 'SEC01', 'executed', NULL),
    ('run_w01_ex_04', 'SEC03', 'executed', NULL),
    ('run_w01_ex_04', 'A01',   'executed', NULL),
    ('run_w01_ex_04', 'A02',   'executed', NULL);

-- run_w01_ex_05 · 검사하지 못함 · 적용할 수 있는 규칙 0건 (DB-3, D2)
INSERT INTO scan_run (scan_run_id, target_id, previous_scan_run_id, status, error_code,
    input_format, input_ext, input_size_bytes, input_line_count, input_fingerprint,
    engine_version, ruleset_version, score_total, score_formula_version, requested_at, finished_at)
VALUES ('run_w01_ex_05', NULL, NULL, 'not_applicable', NULL,
    'unknown', 'dat', 120, 6, 'hmac-sha256:k0:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    'w01-draft', 'mockup-rules-0', NULL, NULL, '2026-12-17T07:40:00Z', '2026-12-17T07:40:00Z');

INSERT INTO scan_run_rule (scan_run_id, rule_id, outcome, skip_reason) VALUES
    ('run_w01_ex_05', 'SEC01', 'skipped', 'format_not_detected'),
    ('run_w01_ex_05', 'SEC03', 'skipped', 'format_not_detected'),
    ('run_w01_ex_05', 'A01',   'skipped', 'format_not_detected'),
    ('run_w01_ex_05', 'A02',   'skipped', 'format_not_detected');

-- run_w01_ex_06 · 실패 · 검사 엔진 시간 초과 (DB-3)
INSERT INTO scan_run (scan_run_id, target_id, previous_scan_run_id, status, error_code,
    input_format, input_ext, input_size_bytes, input_line_count, input_fingerprint,
    engine_version, ruleset_version, score_total, score_formula_version, requested_at, finished_at)
VALUES ('run_w01_ex_06', NULL, NULL, 'failed', 'engine_timeout',
    'html', 'html', 2048, 80, 'hmac-sha256:k0:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    'w01-draft', 'mockup-rules-0', NULL, NULL, '2026-12-17T07:50:00Z', '2026-12-17T07:50:30Z');

INSERT INTO scan_run_rule (scan_run_id, rule_id, outcome, skip_reason) VALUES
    ('run_w01_ex_06', 'SEC01', 'executed', NULL),
    ('run_w01_ex_06', 'A01',   'error',    NULL);

-- run_w01_ex_07 · 진행 중 · 아직 끝나지 않음
INSERT INTO scan_run (scan_run_id, target_id, previous_scan_run_id, status, error_code,
    input_format, input_ext, input_size_bytes, input_line_count, input_fingerprint,
    engine_version, ruleset_version, score_total, score_formula_version, requested_at, finished_at)
VALUES ('run_w01_ex_07', NULL, NULL, 'running', NULL,
    'tsx', 'tsx', 300, 11, 'hmac-sha256:k0:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    'w01-draft', 'mockup-rules-0', NULL, NULL, '2026-12-17T08:00:00Z', NULL);
