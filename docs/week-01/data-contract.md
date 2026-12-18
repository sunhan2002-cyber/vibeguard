# W01-DB-01 · 검사 결과 데이터 계약과 저장 범위

2026-12-17 작성 · 2026-12-19 갱신 · 민우(DB) · 과제 [W01-DB-01 (#4)](https://github.com/sunhan2002-cyber/vibeguard/issues/4)

검사 실행, 발견 항목, 재검사를 어떤 데이터로 기록할지 정한 1주차 계약 초안이다.

| 파일 | 내용 |
|---|---|
| [`db/schema.sql`](db/schema.sql) | 스키마 |
| [`db/seed.sql`](db/seed.sql) | 고정 예시 데이터(합성) |
| [`db/verify.py`](db/verify.py) | 예시 DB 생성·조회, 제약 위반 시험, 지문 시험 벡터 |
| [`db/fingerprint.py`](db/fingerprint.py) | HMAC-SHA256 입력 지문 계약안의 참조 구현 |
| [`db/backend_store_check.py`](db/backend_store_check.py) | 원광 백엔드(PR #10)의 실제 응답을 이 계약대로 저장·조회하는 대조 |
| [`db/evidence/`](db/evidence/) | 두 스크립트의 실행 기록 |

**이 문서가 확정하지 않는 것.** 제품 DB 기술, 보관 기간·삭제 방식(D6), 점수 산식(D4)은 이 문서로 확정하지 않는다. API 필드 이름도 원광의 계약 초안(PR #10)을 따를 뿐 공통 확정은 아니다(Issue #2 질문). 검증에 쓴 SQLite는 계약을 실제로 실행해 보기 위한 수단이며 제품 DB로 정한 것이 아니다.

## 1. 근거 자료와 현재 상태

| 자료 | 이 문서에 반영한 내용 |
|---|---|
| `WEEK_01.md` W01-DB-01 | 작업 항목 (1)~(5), 완료 조건 DB-1~DB-5 |
| Issue #4 팀장 댓글 (12-17) | D3 원본 영구 비저장, 보관 기간·삭제 방식 미결정, 입력 형식·적용 규칙 범위 기록(D2), 점수 산식 버전 고려(D4) |
| Issue #4 팀장 검수·답변 (12-18) | DB-2 보완 요청(비교 행의 실행 소속 강제), Q-DB2 B 확정, QA Q2 A·Q3 A 확정 |
| PR #6 `docs/decisions.md`, `product-scope.md` | D1~D5와 12-18 추가 확정, 공통 식별자 이름 |
| PR #10 `docs/week-01/backend-contract.md`, `backend/` (`af7d1b7`) | 실제 응답 필드 `inspectionId`, `findingId`, `ruleId`, `severity`, `location.line/column`, `appliedRules`, `skippedRules`, 오류 코드 |
| PR #7 `docs/week-01/qa-matrix.md`, `qa/fixtures/code/` (`87d98cb`) | DB에 요청한 증거, 합성 예제 C01~C11, 표지 문자열 |
| `references/` 두 HTML | 규칙 ID, 심각도 4단계, 전후 비교 개념. 목업의 기록은 브라우저 저장소 `vg-log`에만 남는다 |

PR #6·#7·#9·#10은 이 갱신 시점에 모두 열려 있고 병합되지 않았다. 대조는 각 PR 브랜치의 위 커밋을 임시 폴더에 꺼내 실행했다.

## 2. 반영한 결정

| 결정 | 상태 | 데이터 계약에 반영한 방식 |
|---|---|---|
| D2 확장자 제한 없음 | 확정 | `input_ext`(사용자가 준 확장자)와 `input_format`(판별한 형식)을 따로 둔다. `scan_run_rule`에 실행한 규칙과 건너뛴 규칙·이유를 실행마다 기록한다 |
| D3 원본 영구 비저장 | 확정 | 원문, 코드 조각, 수정된 코드를 담는 칼럼이 없다. 설명·권장 조치 문구도 저장하지 않고 `rule_id` + `ruleset_version`으로 다시 찾는다 |
| D3 추가 · Q-DB2 B | 확정 (12-18) | 같은 입력 판별용 지문은 서버 비밀키로 만든 HMAC-SHA256만 저장한다. 일반 해시는 제약으로 거부한다. 형식·정규화는 10절 계약안 |
| D3 추가 · QA Q3 A | 확정 (12-18) | 응답에는 가린 조각이 들어갈 수 있지만 DB에는 조각을 저장하지 않는다. 기존 구조 유지 |
| D4 자체 점수는 나중에 정의 | 확정(산식 미정) | `score_total`, `score_formula_version`은 비워 둘 수 있다. 점수를 넣으려면 산식 버전이 함께 있어야 한다 |
| D5 사용자가 적용 선택 | 확정 | 재검사는 새 실행 행이다. 수정안 적용 기록은 4주차 범위라 이번 스키마에 넣지 않았다 |
| D5 추가 · QA Q2 A | 확정 (12-18) | '사라짐'은 재검사 요청의 수정 전·후 코드로 요청 처리 중에만 판정한다. 요소 목록 테이블은 만들지 않는다 |
| D6 보관 기간·삭제 방식 | **미결정** | 보관 기한 칼럼을 두지 않았다. 실행 단위로 지울 수 있게 하위 기록을 `ON DELETE CASCADE`로 묶었다 |

## 3. 관계

```mermaid
erDiagram
    scan_target ||--o{ scan_run : "대상(선택)"
    scan_run ||--o{ scan_run : "previous_scan_run_id"
    scan_run ||--o{ scan_run_rule : "실행·건너뛴 규칙"
    scan_run ||--o{ finding : "발견 0건 이상"
    scan_run ||--o{ finding_comparison : "재검사 비교"
    finding |o--o{ finding_comparison : "이전·현재 발견"
```

- **검사 대상 `scan_target`** 하나에 검사 실행이 여러 번 있을 수 있다. 단발 검사는 대상 없이 실행만 남길 수 있다.
- **검사 실행 `scan_run`**은 검사 요청 1회다. 재검사도 새 행이며 `previous_scan_run_id`로 이전 실행을 가리킨다.
- **발견 항목 `finding`**은 실행 하나에 속한다. 같은 규칙이 여러 위치에서 나오면 행이 여러 개다.
- **규칙 적용 기록 `scan_run_rule`**은 실행마다 실행한(`executed`), 건너뛴(`skipped`), 실행 중 실패한(`error`) 규칙을 남긴다.
- **재검사 비교 `finding_comparison`**은 재검사 실행에서 이전 실행의 발견과 짝을 지은 결과다. 짝을 짓는 계산은 백엔드가 하고 DB는 결과를 저장한다. 비교 행은 **반드시 그 재검사 실행과 그 이전 실행의 발견만** 가리킬 수 있다(4절, DB-2 보완).

## 4. 필드

자료형은 SQL 표준에 가까운 `VARCHAR`/`INTEGER`로 적었다. 시각은 ISO 8601 UTC 문자열이다. PostgreSQL 같은 DB로 옮기면 `TIMESTAMPTZ`로 바꾼다. **생성 주체**는 값을 만드는 쪽이다.

### scan_target · 검사 대상

| 필드 | 자료형 | 필수 | 생성 주체 | 보관 목적 |
|---|---|---|---|---|
| `target_id` | VARCHAR(64) | 예 (PK) | 백엔드 | 같은 파일·프로젝트의 실행을 묶어 이력 조회 |
| `label` | VARCHAR(200) | 아니오 | 사용자 입력 | 이력 화면에 보일 이름(예: 파일명). 원문 아님 |
| `created_at` | VARCHAR(32) | 예 | 백엔드 | 등록 시각 |

### scan_run · 검사 실행

| 필드 | 자료형 | 필수 | 생성 주체 | 보관 목적 |
|---|---|---|---|---|
| `scan_run_id` | VARCHAR(64) | 예 (PK) | 백엔드 `inspectionId` | 그대로 저장. DB는 형식을 해석하지 않는다 |
| `target_id` | VARCHAR(64) | 아니오 | 백엔드 | 대상별 이력. 단발 검사에서 필요한지는 협의 중 |
| `previous_scan_run_id` | VARCHAR(64) | 아니오 | 백엔드 | 재검사가 가리키는 이전 실행. 첫 검사는 빈 값. 자기 자신은 금지 |
| `status` | VARCHAR(20) | 예 | 백엔드 응답에서 변환 | 5절 상태값 |
| `error_code` | VARCHAR(50) | 실패일 때만 | 백엔드 | 실패 원인 |
| `input_format` | VARCHAR(30) | 아니오 | 백엔드 | 판별한 입력 형식(D2). PR #10은 아직 주지 않음 |
| `input_ext` | VARCHAR(20) | 아니오 | 사용자 입력 | 확장자. 거부 기준이 아니라 기록용(D2) |
| `input_size_bytes` | INTEGER | 아니오 | 백엔드 | UTF-8 바이트 수 |
| `input_line_count` | INTEGER | 아니오 | 백엔드 | 줄 수. 발견 위치가 범위 안인지 확인 |
| `input_fingerprint` | VARCHAR(100) | 아니오 | 백엔드 | HMAC-SHA256 지문(10절). `hmac-sha256:`으로 시작하지 않으면 거부 |
| `engine_version` | VARCHAR(30) | 아니오 | 백엔드 | 결과를 만든 엔진 버전. PR #10은 아직 주지 않음 |
| `ruleset_version` | VARCHAR(30) | 아니오 | 백엔드 | 규칙 묶음 버전. 설명 문구를 다시 찾는 기준. PR #10은 아직 주지 않음 |
| `score_total` | INTEGER | 아니오 | 백엔드 | D4 산식이 정해진 뒤에만 채운다 |
| `score_formula_version` | VARCHAR(30) | 점수가 있으면 | 백엔드 | 산식 버전(D4) |
| `requested_at` | VARCHAR(32) | 예 | 백엔드 | 요청 시각, 이력 정렬 |
| `finished_at` | VARCHAR(32) | 진행 중이 아니면 | 백엔드 | 종료 시각 |

### scan_run_rule · 실행별 규칙 적용 기록

| 필드 | 자료형 | 필수 | 생성 주체 | 보관 목적 |
|---|---|---|---|---|
| `scan_run_id` | VARCHAR(64) | 예 (PK) | 백엔드 | 실행 |
| `rule_id` | VARCHAR(30) | 예 (PK) | 백엔드 `appliedRules[]`, `skippedRules[].ruleId` | 규칙 |
| `outcome` | VARCHAR(20) | 예 | 저장 시 결정 | `executed` / `skipped` / `error` |
| `skip_reason` | VARCHAR(200) | 건너뛰었을 때만 | 백엔드 `skippedRules[].reason` | 미적용 이유(D2). PR #10은 사람이 읽는 문장을 준다. 이유 코드를 따로 받을지는 Q-DB3 |

### finding · 발견 항목

| 필드 | 자료형 | 필수 | 생성 주체 | 보관 목적 |
|---|---|---|---|---|
| `finding_id` | VARCHAR(64) | 예 (PK) | 백엔드 `findingId` | 그대로 저장. PR #10 형식 `<inspectionId>:<번호>`는 전체에서 유일하다 |
| `scan_run_id` | VARCHAR(64) | 예 | 백엔드 | 속한 실행 |
| `rule_id` | VARCHAR(30) | 예 | 백엔드 `ruleId` | 탐지 규칙. 설명·권장 조치 문구를 찾는 키 |
| `severity` | VARCHAR(10) | 예 | 백엔드 `severity` | `critical` / `high` / `medium` / `low` |
| `file_path` | VARCHAR(300) | 아니오 | 백엔드 | 다중 파일 입력 대비. 단일 입력이면 빈 값 |
| `line_start`, `line_end` | INTEGER | 아니오 | 백엔드 `location.line` | 줄 범위. PR #10은 한 줄만 주므로 둘 다 같은 값. 위치를 모르면 빈 값 |
| `column_start` | INTEGER | 아니오 | 백엔드 `location.column` | 열 위치(12-19 추가). 줄 없이 열만 있으면 거부 |

### finding_comparison · 재검사 비교

| 필드 | 자료형 | 필수 | 생성 주체 | 보관 목적 |
|---|---|---|---|---|
| `comparison_id` | VARCHAR(64) | 예 (PK) | 백엔드 | 비교 행 구분 |
| `scan_run_id` | VARCHAR(64) | 예 | 백엔드 | 재검사 실행 |
| `previous_scan_run_id` | VARCHAR(64) | 예 | 백엔드 | 비교 대상인 이전 실행(12-19 추가). 재검사 실행의 `previous_scan_run_id`와 같아야 한다 |
| `previous_finding_id` | VARCHAR(64) | resolved·remained | 백엔드 | 이전 실행의 발견 |
| `finding_id` | VARCHAR(64) | remained·new | 백엔드 | 재검사 실행의 발견 |
| `outcome` | VARCHAR(10) | 예 | 백엔드 | `resolved`(해결) / `remained`(그대로) / `new`(새로 생김) |

**DB-2 보완 (12-19).** 검수에서 이전·현재 발견 ID를 뒤바꾼 비교 행이 저장되는 문제가 나왔다. 저장 서비스가 아니라 DB 제약으로 막았다. 어떤 백엔드 코드가 저장하든 같은 규칙이 적용되게 하기 위해서다. 트리거 없이 표준 SQL 복합 외래 키만 써서 다른 DB로도 옮길 수 있다.

| 제약 | 막는 것 |
|---|---|
| `fk_cmp_run_prev`: (`scan_run_id`, `previous_scan_run_id`) → `scan_run`의 같은 짝 | 비교 행의 이전 실행이 재검사의 실제 이전 실행과 다름. 이전 실행이 없는 첫 검사에 비교 행을 다는 것 |
| `fk_cmp_prev_fnd`: (`previous_finding_id`, `previous_scan_run_id`) → `finding` | 이전 발견이 이전 실행이 아닌 다른 실행에 속함 |
| `fk_cmp_cur_fnd`: (`finding_id`, `scan_run_id`) → `finding` | 현재 발견이 현재 실행이 아닌 다른 실행에 속함 |
| `uq_cmp_prev`, `uq_cmp_cur` | 한 재검사에서 같은 발견을 두 번 짝지음 |

발견 ID가 빈 값인 쪽(resolved의 현재 발견, new의 이전 발견)은 외래 키 검사를 하지 않는다. 그 쪽은 `ck_cmp_shape`가 빈 값이어야 한다고 강제한다. `verify.py`의 [DB-2 보완] 절이 검수에서 재현한 입력을 포함해 잘못된 비교 8가지가 거부되고, 올바른 비교는 저장되는지 확인한다.

**'사라짐'.** QA Q2 A로 정해져서 재검사 요청에 수정 전·후 코드를 함께 받아 요청 처리 중에만 판정한다. 요소 목록은 저장하지 않는다. 판정 결과(사라진 요소 수, 판정 미실행 여부)를 실행 메타데이터로 남길지는 원광의 재검사 API 계약이 나온 뒤 맞춘다. PR #10에는 아직 재검사 API가 없다.

## 5. 상태값

| `status` | 의미 | 발견 항목 | 화면 표시(태환 참고) |
|---|---|---|---|
| `running` | 검사 진행 중 | 없음 | 진행 중 |
| `completed` | 검사 완료. 실행한 규칙 1개 이상 | 0건 이상 | 발견 0건이면 **문제 없음** + 검사 범위, 1건 이상이면 결과 있음 |
| `not_applicable` | 적용할 수 있는 규칙이 0개 | 없음 | **검사하지 못함**(적용 규칙 0건). 통과·점수로 표시하지 않음 |
| `failed` | 검사 중 실패(시간 초과, 엔진 오류 등) | 없음 | 오류 + 재시도 안내. 0점·통과로 바꾸지 않음 |

- **문제 없음은 별도 상태가 아니다.** `completed`이고 발견 0건인 경우다.
- **PR #10 응답에서 변환하는 규칙.** 백엔드는 200 응답에 항상 `status: "completed"`를 준다. 저장할 때 `appliedRules`가 비어 있으면 `not_applicable`로, 그 밖에는 `completed`로 저장한다. C04(.py)와 C10(.js)은 현재 백엔드의 유일한 규칙 A01(이미지 태그)이 적용되지 않아 `not_applicable`로 저장됐다.
- **검사 전에 거부된 요청은 실행 행을 만들지 않는다.** PR #10의 4xx 응답(`EMPTY_INPUT`, `INVALID_INPUT`, `UNREADABLE_INPUT`, `INPUT_TOO_LARGE`)에는 `inspectionId`가 없다. 대조에서 C05(빈 입력)·C07(읽을 수 없는 입력)이 실행 행을 남기지 않는 것을 확인했다.
- **500 `INSPECTION_FAILED`도 지금은 저장할 수 없다.** 오류 응답에 `inspectionId`가 없기 때문이다. 실패한 검사를 `failed`로 이력에 남기려면 백엔드가 실패 응답에도 실행 ID를 주거나 저장 계층에 직접 기록해야 한다(Q-DB3).
- 다음 두 규칙은 애플리케이션이 지키고 `verify.py`가 조회로 확인한다. (1) 완료가 아닌 실행에는 발견 항목이 없다. (2) `completed`는 실행한 규칙이 1개 이상이다.

## 6. 백엔드 응답과 DB의 대응 (원광, PR #10)

| PR #10 응답 | PR #6 공통 이름 | DB 위치 | 대조 결과 |
|---|---|---|---|
| `inspectionId` (UUID) | `scan_run_id` | `scan_run.scan_run_id` | 그대로 저장됨. 36자 |
| `findings[].findingId` (`<UUID>:<번호>`) | `finding_id` | `finding.finding_id` | 그대로 저장되고 응답 값과 같음. 38자 |
| `findings[].ruleId` | `rule_id` | `finding.rule_id` | 저장됨 |
| `findings[].severity` (`high`) | — | `finding.severity` | 값 이름이 같아 변환 없음 |
| `findings[].location.line`, `.column` | `location` | `line_start`·`line_end`, `column_start` | C01 A01이 9번째 줄 3열로 저장됨 |
| `status` | `status` | `scan_run.status` | 5절 규칙으로 변환 |
| `appliedRules[]` | — | `scan_run_rule` `executed` | 저장됨 |
| `skippedRules[].ruleId`, `.reason` | — | `scan_run_rule` `skipped`, `skip_reason` | 문장 그대로 저장됨 |
| `explanation`, `recommendation`, `evidence`, `snippet` | — | **저장 안 함** | D3, QA Q3 |
| (없음) | `previous_scan_run_id` | `scan_run.previous_scan_run_id` | 백엔드에 재검사 입력이 없어 대조 스크립트가 직접 연결 |
| (없음) | — | `input_fingerprint`, `input_size_bytes`, `input_line_count` | 대조 스크립트가 메모리의 입력으로 계산. 제품에서는 백엔드가 계산 |
| (없음) | — | `requested_at`, `finished_at`, `ruleset_version`, `engine_version` | 시각은 대조 스크립트가 기록. 버전은 빈 값 |

**원광에게 요청할 것(14절 Q-DB3).** 응답 또는 저장 계층에 `ruleset_version`(설명 문구를 다시 찾는 기준), 요청·종료 시각, 재검사의 이전 실행 ID, 실패 시 실행 ID가 필요하다. 미적용 이유는 화면 문장과 별도로 짧은 이유 코드(예: `no_img_tag`)가 있으면 통계와 다국어 표시에 유리하다.

## 7. 검사 이력 조회의 최소 필드 (태환)

`scan_run_summary` 뷰가 이력 목록 한 줄에 필요한 값을 준다.

`scan_run_id`, `target_id`, `previous_scan_run_id`, `status`, `error_code`, `input_format`, `ruleset_version`, `requested_at`, `finished_at`, `score_total`, `score_formula_version`, `finding_count`, `executed_rule_count`, `skipped_rule_count`

- 대상별 이력은 `target_id`와 `requested_at` 순으로 조회한다(인덱스 `ix_scan_run_target`).
- 재검사 흐름은 `previous_scan_run_id`를 따라간다. `verify.py`의 DB-2 절에 재귀 조회 예시가 있다.
- `score_total`은 D4 산식 전까지 비어 있다. 빈 값을 0점으로 표시하지 않는다.
- `input_fingerprint`는 이력 화면에 보여 주지 않는다. 같은 입력인지는 "같은 코드로 다시 검사함" 같은 표시로만 쓴다.

## 8. 고정 예시 ID (기훈)

`seed.sql`의 값은 **모두 합성 예시**다. 실제 진단 결과나 백엔드가 만든 ID가 아니다. 규칙 ID는 목업 것을 빌려 썼다. `input_fingerprint` 값(`hmac-sha256:k0:aaaa…`)은 형식만 맞춘 자리표시 값이며 실제 지문으로 취급하지 않는다.

| `scan_run_id` | 상황 | `previous_scan_run_id` | 발견 | 검증 항목 |
|---|---|---|---|---|
| `run_w01_ex_01` | 첫 검사, 결과 있음 | 없음 | `fnd_w01_ex_01_a` SEC01 critical L15, `fnd_w01_ex_01_b` A01 high L9 | DB-1 |
| `run_w01_ex_02` | 수정한 입력의 재검사 | `run_w01_ex_01` | `fnd_w01_ex_02_a` A01 L9, `fnd_w01_ex_02_b` SEC03 L18 · 비교: 해결 1, 그대로 1, 새로 생김 1 | DB-2 |
| `run_w01_ex_03` | 같은 입력의 재검사 | `run_w01_ex_01` | `fnd_w01_ex_03_a`, `fnd_w01_ex_03_b` · 비교: 그대로 2 | DB-2 |
| `run_w01_ex_04` | 문제 없음(대상 없는 단발 검사) | 없음 | 0건, 실행 규칙 4개 | DB-3 |
| `run_w01_ex_05` | 검사하지 못함 | 없음 | 0건, 건너뛴 규칙 4개(`format_not_detected`) | DB-3 |
| `run_w01_ex_06` | 실패(`engine_timeout`) | 없음 | 0건 | DB-3 |
| `run_w01_ex_07` | 진행 중 | 없음 | 0건 | DB-3 |

검사 대상 예시 ID는 `tgt_w01_ex_signup`이다. 백엔드 실제 응답 ID는 실행마다 바뀌므로 고정 예시로 쓰지 않는다.

## 9. 원문 비저장(D3)과 재현 한계 (DB-4)

D3는 B(원본 영구 비저장)로 확정됐다. 아래는 확정 전 두 대안이 저장 구조를 어떻게 바꾸는지 비교한 것이다.

| 항목 | A 원문 저장 | B 원문 비저장 (확정) |
|---|---|---|
| 추가 테이블·칼럼 | 원문 본문(또는 암호화 본문), 발견별 코드 조각, 수정안 코드 | 없음. HMAC 지문 칼럼 하나(Q-DB2 B) |
| 추가로 정할 것 | 암호화, 접근 권한, 비밀값 가림, 삭제 요청 처리, 백업 범위 | 보관 기간·삭제 방식(D6), 지문 키 관리 |
| 재검사 | 서버가 이전 원문으로 다시 돌릴 수 있음 | 사용자가 코드를 다시 보내야 함 |

**결과 요약만으로 할 수 있는 것**

- 어떤 실행이 언제, 어떤 상태로 끝났는지와 실패 원인 코드
- 실행 1건의 발견 목록: 규칙, 심각도, 줄·열 위치, 개수
- 실행한 규칙과 건너뛴 규칙, 건너뛴 이유(검사 범위 표시)
- 설명·권장 조치 문구. `rule_id` + `ruleset_version`으로 규칙 문서를 다시 찾는다. 그 버전의 규칙 문서를 보관하는 것이 전제다
- 재검사 흐름(이전 실행 연결)과 해결·그대로·새로 생김 개수
- 같은 코드를 다시 검사했는지 여부. 같은 키로 만든 HMAC 지문끼리만 비교할 수 있다
- 점수의 근거. 산식이 정해진 뒤 `score_formula_version`이 함께 저장된 경우에만

**결과 요약만으로 할 수 없는 것**

- 과거 실행을 서버에서 다시 돌리기. 새 규칙 버전으로 옛 입력을 재검사하기
- 문제가 있던 코드 조각을 나중에 다시 보여 주기. 응답 시점에만 가린 조각이 나가고(QA Q3) 기록에는 위치만 남는다
- 수정 전후 코드 차이(diff) 다시 보기, 수정안 다시 만들기
- 과거 재검사의 '사라짐' 판정을 다시 계산하기. 요청 처리 중에만 판정한다(QA Q2)
- 탐지가 맞았는지(오탐 여부) 나중에 확인하기
- 지문으로 원래 코드를 알아내기. 지문은 같은지 다른지만 알려 준다
- 키를 바꾼 뒤 옛 지문과 새 지문 비교하기. 키 ID가 다르면 비교하지 않는다

## 10. HMAC-SHA256 입력 지문 계약안 (Q-DB2 B, 원광과 맞출 것)

팀장 결정에 따라 원광과 계약안을 내고 보관 기간은 D6에서 확인한다. 아래는 민우 쪽 제안이며 원광의 확인 전이다.

| 항목 | 계약안 | 이유 |
|---|---|---|
| 저장 형식 | `hmac-sha256:<키 ID>:<소문자 16진수 64자>` | 알고리즘과 키를 함께 남겨 키 교체 뒤에도 구별할 수 있다. DB는 `hmac-sha256:`으로 시작하지 않는 값을 거부한다 |
| 키 ID | 1~16자, `:` 없음 | 키 교체 구별용 이름. 키 자체가 아니다 |
| 키 | 서버 환경 변수 등으로 주입. 저장소·로그·DB에 남기지 않음 | Q-DB2 B 결정 |
| 계산 대상 | 요청의 `code` 문자열 | 백엔드가 받은 입력 그대로 |
| 정규화 | (1) 맨 앞 BOM 한 개 제거 (2) CRLF·CR을 LF로 (3) UTF-8로 인코딩. 그 밖의 공백·대소문자·유니코드 형태는 바꾸지 않음 | 운영체제만 다른 같은 코드는 같게 본다. 공백까지 지우면 줄·열 위치가 다른 코드를 같은 입력으로 보게 된다 |
| 비교 범위 | 같은 키 ID끼리, 같은 대상(`target_id`) 또는 재검사 흐름 안에서만 | 서로 다른 사용자의 지문을 비교하면 "누군가 같은 코드를 냈다"는 사실이 드러날 수 있다. 사용자 구분이 생기면 사용자 범위로 좁힌다 |
| 보관 기간 | **D6 미결정** | 결과 메타데이터와 함께 정한다 |

**시험 벡터.** 키 `vg-w01-test-key-not-for-production`(시험 전용), 키 ID `t1`. 같은 값을 Python(`fingerprint.py`)과 Node(`crypto.createHmac`)로 각각 계산해 일치를 확인했다. 원광의 구현도 이 값이 나와야 한다.

| 입력 | 지문 |
|---|---|
| `<img src="x.png">` | `hmac-sha256:t1:ec0ffa77ed66c542cc010990fb5b9e683e4139d1e048d678a611a3e1c02426d9` |
| `\ufeffa\r\nb\rc` (BOM·CRLF·CR) | `hmac-sha256:t1:370c4294a90e3be38216ae318ca163fad7bbf363a40bfa970083782362ed0f69` |
| `a\nb\nc` | 위와 같음 |

## 11. 기술 선택 근거와 실행 방법 (DB-5)

**선택.** 1주차 검증용으로 SQLite(Python 표준 라이브러리 `sqlite3`)를 썼다.

**근거.** 제품 서버 스택이 정해지지 않았다. 원광의 PR #10도 Node 표준 라이브러리만 쓴 로컬 API이며 제품 스택 확정이 아니라고 밝혔다. 그래서 특정 DB 서버를 가정하지 않고, 팀원 누구나 설치 없이 같은 결과를 재현할 수 있는 방법을 골랐다. 스키마는 SQLite 전용 문법(트리거, JSON 함수, `AUTOINCREMENT`)을 쓰지 않는다. 비교 행 검증도 표준 복합 외래 키로 했다. 제품 DB 선택은 백엔드 기술과 배포 환경이 정해진 뒤 따로 결정한다.

**실행.** 저장소 루트에서 실행한다.

```powershell
python docs/week-01/db/verify.py
```

`--db <경로>`를 주면 파일 DB로 만든다. 이미 있는 파일은 덮어쓰지 않는다. 모두 통과하면 종료 코드 0이다.

백엔드 대조는 Node 20 이상이 더 필요하다. PR #10과 PR #7이 병합되기 전에는 두 브랜치의 폴더를 임시 위치에 꺼내 경로를 준다.

```powershell
python docs/week-01/db/backend_store_check.py --backend-dir <PR #10의 backend 폴더> --fixtures-dir <PR #7의 docs/week-01/qa/fixtures/code 폴더>
```

이 스크립트는 빈 포트에 백엔드를 띄운다. 그다음 예제 8건을 보내고, 응답을 임시 DB에 저장해 조회한다. 끝나면 서버를 끄고 임시 DB를 지운다. 지문 키는 실행마다 새로 만들고 출력하지 않는다.

## 12. 완료 조건별 검증

`문서` = 이 문서에 정의됨. `실제 실행` = 스크립트로 SQLite에 만들고 조회해 확인함. 실행 환경은 Windows 11, Python 3.14.0, SQLite 3.50.4, Node 24.11.0이다.

| ID | 문서 | 실제 실행 | 근거 |
|---|---|---|---|
| DB-1 실행 1건과 문제 여러 건 | 3·4절 | 확인됨: 예시 `run_w01_ex_01`에 발견 2건. 백엔드 실제 응답(C01)의 발견도 ID 그대로 저장·조회 | `verify-output.txt` [DB-1], `backend-store-check.txt` [대조 1] |
| DB-2 재검사 구별·연결 | 3·4·10절 | 확인됨: 재검사가 새 ID와 `previous_scan_run_id`를 가짐. **검수에서 나온 뒤바뀐 비교 행을 포함해 잘못된 비교 8가지가 DB 제약으로 거부됨**(12-19 보완). 백엔드 실제 응답에서 같은 입력은 같은 HMAC 지문, 수정 입력은 다른 지문 | [DB-2], [DB-2 보완], [지문], [대조 3] |
| DB-3 문제 없음·실패도 상태로 표현 | 5절 | 확인됨: 예시의 다섯 상태 구별. 백엔드 실제 응답에서 문제 있음·문제 없음·검사하지 못함 저장, 4xx는 실행 행 없음 | [DB-3], [대조 2] |
| DB-4 원문 비저장 시 재현 가능·불가 | 9절 | 확인됨: 원문·조각 칼럼이 없음. 백엔드 실제 저장 후 DB 파일에서 C10 표지 문자열과 C01 원문 0건 | [DB-4], [대조 4] |
| DB-5 예시 데이터 생성·조회 절차 | 11절 | 확인됨: 메모리 DB·파일 DB 생성·조회. 백엔드 실제 응답 저장·조회 | 두 실행 기록 전체 |

**확인 불가 또는 범위 밖**

- 백엔드의 재검사(전후 비교) 결과를 `finding_comparison`에 저장하는 대조. PR #10에 재검사 API가 없다. 비교 행 제약은 예시 데이터로만 확인했다.
- 500 `INSPECTION_FAILED` 응답의 `failed` 저장. 응답에 실행 ID가 없다.
- 백엔드가 직접 DB에 쓰는 흐름. 지금은 대조 스크립트가 응답을 받아 저장한다. 원광의 저장 계층이 생기면 같은 대조를 다시 한다.
- 실제 배포 환경의 로그 누출 검사(QA Q-C12 전체). DB 파일 부분만 확인했다.

## 13. 미완료 사항과 결정 대기

| 항목 | 상태 | 다음 할 일 |
|---|---|---|
| D6 보관 기간·사용자별 삭제(지문 포함) | 미결정 | 저장·삭제 선택안을 2주차 API·DB 계약 전에 작성한다. 재검사가 가리키는 첫 실행은 연결을 먼저 끊어야 지울 수 있다(외래 키로 확인). 이 처리 방식도 D6에서 정한다 |
| Q-DB1 ID 형식 | 질문 유지 | PR #10의 형식은 추천안 A와 호환된다. 공통 확정은 Issue #2 질문과 함께 기다린다 |
| Q-DB3 상태·심각도·이유 코드·실패 기록 | 질문 유지 | 5·6절의 변환 규칙으로 저장은 가능하다. 백엔드에 버전·시각·이전 실행 ID·실패 실행 ID 요청 |
| HMAC 지문 계약(10절) | 원광 확인 대기 | 시험 벡터로 구현 일치 확인 |
| 재검사 비교 저장 | 백엔드 재검사 API 대기 | API가 나오면 `backend_store_check.py`에 재검사 대조 추가 |
| 수정안 적용 기록(D5) | 4주차 범위 | 수정안 ID, 대상 발견, 적용·보류 상태만 담는 테이블을 4주차에 제안. 수정 코드는 저장하지 않는다 |
| 제품 DB 기술 | 미정 | 백엔드 기술 결정 후 스키마를 옮기고 같은 검증을 다시 실행 |

## 14. 기획·인터페이스 질문

[W01-DB-01 Issue (#4)](https://github.com/sunhan2002-cyber/vibeguard/issues/4) 댓글로 올렸고 [W01-PM-01 (#1)](https://github.com/sunhan2002-cyber/vibeguard/issues/1)과 연결했다.

| ID | 질문 | 상태 (12-19) | 추천 | 영향 |
|---|---|---|---|---|
| Q-DB1 | `scan_run_id`·`finding_id`를 누가, 어떤 형식으로 만드나? | 답 대기. 원광도 Issue #2에서 같은 질문을 했다 | A 백엔드가 만든 전체 유일 문자열(64자 이하)을 그대로 저장. PR #10의 `UUID`, `UUID:번호`는 이미 호환된다 | 원광, 태환, 기훈 |
| Q-DB2 | 같은 입력 판별용 지문을 저장해도 되나? | **B 확정 (12-18)**. 계약안은 10절 | — | 원광, 기훈 |
| Q-DB3 | 상태·심각도 값 이름과, 검사 전에 거부된 요청을 실행으로 남길지 | 답 대기 | 상태 4개와 심각도 4개를 그대로 쓴다. 백엔드 `completed` + 적용 규칙 0개는 저장 시 `not_applicable`로 바꾼다. 4xx는 실행 행을 만들지 않는다. 500도 이력에 남기려면 실행 ID가 필요하다 | 원광, 태환, 기훈 |
