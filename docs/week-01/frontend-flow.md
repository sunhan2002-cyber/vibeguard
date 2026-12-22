# W01-FE-01 · 입력부터 결과까지 첫 화면 흐름

2026-12-18 · 작성 태환(프론트엔드) · 과제 [W01-FE-01 (#3)](https://github.com/sunhan2002-cyber/vibeguard/issues/3)

> 아래 본문은 태환의 **최초 제출 당시 기록**이다. 이후 실제 백엔드 연결 결과와 실행 방법은 [1주차 통합 시연](integration-demo.md)을 따른다. 현재 화면은 `POST /api/inspections`에 `{ "code": "…" }`를 보내고 백엔드의 `inspectionId`·`appliedRules`·`findings` 응답을 표시한다. 예시 모드는 여전히 고정 자료이며, DB 이력과 수정 전후 자동 비교는 연결되지 않았다.

**한 줄 요약.** 코드 입력 → 검사 요청 → 진행 / 결과 있음 / 문제 없음 / 검사 규칙 미적용 / 오류 화면을 만들었다. **실제 백엔드 API에는 연결하지 않았다.** 원광의 `backend-contract.md`와 API가 저장소에 없어서, 응답 필드는 `frontend/src/contract.js` 한 곳에 *가정*으로 모았다. 기본 모드의 결과는 모두 "예시 응답 — 실제 검사 아님"으로 표시된다.

## 1. 화면 흐름 (목업에서 추린 것)

| 목업(`VG(VibeGuard) 목업.html`)에서 가져온 것 | 이 화면에서 한 일 |
|---|---|
| 큰 코드 입력칸, "붙여넣으세요" | 입력칸 하나. 파일 종류·확장자로 막지 않는다(D2) |
| 점수 중심 결과 | **가져오지 않음.** D4 산식이 정해질 때까지 점수 표시 없음 |
| 위에서부터 급한 순서의 "고칠 것" 목록, 쉬운 설명 | 문제 ID·규칙 ID·위치·심각도·쉬운 설명·고치는 법·가려진 코드 조각 |
| "코드는 이 브라우저 밖으로 보내지 않아요" | **쓰지 않음.** 실제 API 모드는 "서버로 전송합니다"라고 안내한다 |
| 한계 문구(`LIMIT`) | "검사 범위 안에서만 확인했고 안전을 보증하지 않아요" |
| 수정 전후 검증, 디자인 조언, 기록, 용어 사전, 보고서 | 1주차 범위 밖이라 만들지 않음 |

### 상태

| 화면 상태 | 서버 `status`(가정, PR #8 5절) | 표시 |
|---|---|---|
| 입력 안내 | — | 비었거나 공백뿐이면 요청을 보내지 않고 입력칸 아래 안내(FE-4) |
| 진행 중 | 요청 중 / `running` | "검사 중이에요", 버튼 비활성(중복 전송 방지) |
| 결과 있음 | `completed` + 발견 1건 이상 | 문제 N개, 항목마다 문제 ID·규칙 ID·위치·설명 + 검사 범위 |
| 문제 없음 | `completed` + 발견 0건 + 실행 규칙 1개 이상 | "문제 없음" + **실행한 규칙·적용하지 못한 영역**을 같이 표시 |
| 검사 규칙 미적용 | `not_applicable` | "검사하지 못했어요 (적용된 규칙 0개)". 문제 없음과 다른 제목·문구 |
| 오류 | `failed`, HTTP 오류, 연결 실패, 시간 초과(15초), 응답 형식 불일치 | 원인별 안내 + 오류 코드 + 다시 시도 |

원칙: **알 수 없는 것을 "문제 없음"으로 바꾸지 않는다.** `completed`인데 실행 규칙이 0개이거나, 모르는 `status`이거나, 필수 필드가 없으면 오류(응답 형식 불일치)로 보인다.

## 2. 파일 구성

```
frontend/
  index.html            화면 뼈대(라벨·aria-live 영역)
  src/contract.js       ★ 서버 계약 가정이 모인 유일한 곳: 요청/응답 필드, status 매핑, 검증
  src/adapters.js       apiAdapter(실제 fetch) / sampleAdapter(고정 예시 — 입력 코드를 읽지 않음)
  src/main.js           폼·상태 전환·결과 렌더링(DOM textContent만 사용, innerHTML 없음)
  tests/contract.test.mjs   계약 검증 단위 테스트 6건
  tests/e2e.py              브라우저 조작 검증(Playwright + 시스템 Chrome)
  tests/stub-api.mjs        ★ 테스트 전용 스텁. 원광의 백엔드가 아니다
```

실행: `cd frontend && npm install && npm run dev` (개발) / `npm run build` (빌드) / `npm test` (단위 테스트).

## 3. 가정한 API 계약 (원광과 확정 전)

`POST {API 주소}/scans`, 본문 `{ "content": "<코드 원문>" }`.

```jsonc
{
  "scan_run_id": "…", "status": "completed|not_applicable|failed|running",
  "error_code": "…",                       // failed일 때
  "ruleset_version": "…",
  "executed_rules": [{ "rule_id": "SEC01" }],
  "skipped_rules":  [{ "rule_id": "A01", "skip_reason": "format_not_detected" }],
  "findings": [{
    "finding_id": "…", "rule_id": "SEC01", "severity": "critical|high|medium|low",
    "location": { "file_path": null, "line_start": 15, "line_end": 15 },
    "easy_explanation": "…", "recommended_action": "…", "masked_excerpt": "…"
  }]
}
```

이름의 근거: `scan_run_id`·`finding_id`·`rule_id`·`location`·`status`는 PR #6 공통 식별자, `status` 값·`skip_reason`·심각도 4단계는 PR #8 `data-contract.md`. **`executed_rules`, `skipped_rules`, `easy_explanation`, `recommended_action`, `masked_excerpt`, 요청 본문 `content`, 경로 `/scans`는 내가 가정한 이름이다.** 질문은 Issue #3 댓글(Q-FE1~5)에 남겼다.

## 4. 프라이버시

- 예시 모드는 입력한 코드를 읽지도 전송하지도 않는다(브라우저 요청 기록으로 확인).
- 실제 API 모드는 코드를 서버로 보낸다. 화면에 그렇게 적었다. 목업의 "브라우저 밖으로 보내지 않아요"는 어디에도 없다.
- 코드·결과를 `localStorage`/`sessionStorage`/쿠키에 저장하지 않는다(확인: 0건). 요청은 `credentials: 'omit'`, `cache: 'no-store'`.
- 서버가 원본을 저장하지 않는다는 것은 D3 *정책*이다. 실제 서버가 그렇게 동작하는지는 확인하지 않았다.

## 5. 완료 조건별 보고

범례: **구현됨** 코드가 있음 · **테스트됨** 자동 검사를 작성해 통과 · **실행 확인됨** 브라우저를 직접 조작해 화면을 봄. 증거는 `docs/week-01/frontend/evidence/`(스크린샷 13장, `e2e-result.json` 26항목 전부 통과).

| 조건 | 구현됨 | 테스트됨 | 실행 확인됨 | 비고 |
|---|---|---|---|---|
| FE-1 합성 코드 입력·검사 시작 | 예 | 예(e2e) | 예 | 예시 모드와 스텁 API 경로 둘 다. **실제 BE로는 아님** |
| FE-2 진행·결과 있음·결과 없음·오류 구별 | 예 | 예 | 예 | 결과 없음은 "문제 없음"과 "규칙 미적용" 둘로 나눔 |
| FE-3 문제 ID·위치·쉬운 설명 | 예 | 예 | 예 | 설명이 응답에 없으면 "응답에 없어요"로 표시 |
| FE-4 빈 입력은 전송 없이 안내 | 예 | 예 | 예 | 빈 값·공백만 둘 다. 요청 기록에 `/scans` 0건 확인 |
| FE-5 키보드만으로 입력·실행·결과 확인 | 예 | 예 | 예 | Tab으로 입력칸→검사 버튼, Enter 실행, 결과 제목으로 포커스 이동. 화면낭독기로는 확인하지 않음 |
| FE-6 API 연결·예시 사용 명시 | 예 | — | — | 아래 6절 |

## 6. FE-6: 실제 API 연결 여부

- **실제 백엔드(원광) 연결: 하지 않음. 확인 불가.** 저장소에 서버 코드·`backend-contract.md`·PR이 없다(2026-12-18 기준 열린 PR은 #6·#7·#8).
- **예시 데이터 사용: 예.** 기본 모드의 4가지 결과는 `adapters.js`의 고정 예시이며 화면에 "예시 응답입니다. 실제 검사 결과가 아니에요."가 항상 붙는다. 예시 모드의 상태는 입력한 코드가 아니라 사용자가 고른 예시 상태로 정해진다(코드와 결과가 관련 있어 보이지 않게).
- **테스트 스텁:** `tests/stub-api.mjs`로 "실제 API" 경로(fetch → 검증 → 표시)를 확인했다. 스텁 응답은 내가 만든 것이라 **원광 API와의 호환 증거가 아니다.**
- 통합 판정(원광 응답 한 건이 이 화면에 표시)은 **미확인**이다.

## 7. 미완료·한계

- 실제 API 연결, 필드 이름 확정, 오류 코드 목록, 진행 중 응답 처리(폴링 여부) — 원광 계약 대기.
- 설명·고치는 법·미적용 이유 문구의 출처(서버 제공 vs 규칙 문서 조회) 미정. 현재는 서버가 주는 값을 그대로 표시하고, `skip_reason`은 두 가지(`format_not_detected` 등)만 한글로 바꾼다.
- 입력 크기 한도 미정이라 화면에서 제한하지 않았다.
- 같은 입력 재검사 표시(Q-DB2 B), 수정 전·후 비교(QA Q2), 파일 열기 버튼은 1주차 범위를 넓히지 않으려고 만들지 않았다.
- 화면낭독기·모바일 폭·다른 브라우저는 확인하지 않았다(Chrome, 폭 900px 한 가지).
- 화면 확인 중 발견해 고친 결함 2건: 숨긴 입력칸이 CSS 때문에 보이던 문제, 결과 영역에 `null` 글자가 찍히던 문제.
