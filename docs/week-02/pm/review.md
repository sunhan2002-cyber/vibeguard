# 2주차 5명 과제 검수 · W02-PM-01

**후속 검수** · 2026-12-28 기준 [최신 48개 판정과 보완 요청](recheck.md) 및 [제품·계약·통합 확인 결과](integration-audit.md)를 참고한다. 아래 표는 최초 검수 당시의 기록이다.

2026-12-27 · 검사 기준: [2주차 검증표](../verification.md) · 확인한 기준 `main` 커밋 `38ac4e0` · 미병합 PR [#18 태환](https://github.com/sunhan2002-cyber/vibeguard/pull/18) `7cedefa`, [#19 기훈](https://github.com/sunhan2002-cyber/vibeguard/pull/19) `0cd29f6`, [#20 민우](https://github.com/sunhan2002-cyber/vibeguard/pull/20) `6bdcde1`. 과제 Issue [#13 선한](https://github.com/sunhan2002-cyber/vibeguard/issues/13), [#14 태환](https://github.com/sunhan2002-cyber/vibeguard/issues/14), [#15 원광](https://github.com/sunhan2002-cyber/vibeguard/issues/15), [#16 민우](https://github.com/sunhan2002-cyber/vibeguard/issues/16), [#17 기훈](https://github.com/sunhan2002-cyber/vibeguard/issues/17). 이 문서의 판정은 위 커밋과 아래 독립 실행 시점에 한한다. 이후 제출은 다시 검사한다.

`완료`는 요구된 동작·테스트·실행 증거를 확인했을 때, `부분 완료`는 관련 동작 일부만 확인했을 때, `미완료`는 제출된 코드/산출물에서 요구 동작이 없을 때, `확인 불가`는 실행/권한/자료 부족으로 판정할 수 없을 때 쓴다. 스텁/대역 응답으로 제품 기능을 완료 처리하지 않는다.

## 담당자별 판정

| 담당/ID | 판정 | 코드·문서·실행 근거와 남은 조건 |
|---|---|---|
| 선한 PM-1 | **완료(이 문서와 함께 제출 시)** | [F1 대상 사용자와 VibeGuard 사용자 흐름](user-journeys.md)을 분리하고 입력→메모 추가→목록 변화, F2 사라짐, 화면 문구를 명시했다. |
| 선한 PM-2 | **완료(문서화 기준)** | [결정 기록 D6·D9~D12](../../decisions.md)에 확정/대기, 선택지, 추천, 영향을 구별했다. 후속 결정으로 D6·D9·D10은 모두 A로 확정됐다. |
| 선한 PM-3 | **완료(이 문서와 함께 제출 시)** | 이 표의 5명 19개 항목, 실행 근거, 아래 보완 메시지와 I-1~I-5를 기록했다. 팀원 재제출/통합 판정은 후속 검사 대상이다. |
| 태환 FE-1 | **완료** | [PR #18 화면·키보드 캡처](https://github.com/sunhan2002-cyber/vibeguard/blob/7cedefa/docs/week-02/frontend/evidence/02-mobile-keyboard.png)와 [실행 기록](https://github.com/sunhan2002-cyber/vibeguard/blob/7cedefa/docs/week-02/frontend/README.md)에서 다섯 목적지를 찾아 이동하고 390px/키보드 상태를 확인. 독립 `frontend` 테스트 12/12, 빌드 성공. |
| 태환 FE-2 | **부분 완료** | [스텁 마커와 상세 패널](https://github.com/sunhan2002-cyber/vibeguard/blob/7cedefa/docs/week-02/frontend/evidence/03-stub-marker.png)은 같은 ID를 쓰고 좌표 없는 실제 W01 응답에 거짓 마커는 없었다. F1의 **제품 API 응답→실제 미리보기→마커** 연결은 없다. |
| 태환 FE-3 | **부분 완료** | [스텁 목록 조작](https://github.com/sunhan2002-cyber/vibeguard/blob/7cedefa/docs/week-02/frontend/evidence/04-stub-features.png)은 추가·수정·제외와 미확인을 보여준다. 서버 저장·F2 재검사 반영 없음. `frontend/src/workflow.js`의 기능 종류에 `input`이 빠져 F1 입력칸 표시 계약과도 어긋난다. |
| 태환 FE-4 | **부분 완료** | [스텁 산출물 조작](https://github.com/sunhan2002-cyber/vibeguard/blob/7cedefa/docs/week-02/frontend/evidence/05-stub-delivery.png)은 다운로드/만료/권한 거부 UI를 확인. 실제 검사 후 만들어진 ZIP·PDF·PR 응답과 연결되지 않았다. |
| 원광 BE-1 | **미완료** | #15에 2주차 백엔드 제출 PR/브랜치가 확인되지 않았다. 현재 `backend/server.js`는 W01 오류 응답만 있다. E1 전체의 구별·부분 실패 응답/UI 연결 증거 없음. |
| 원광 BE-2 | **미완료** | 실제 수정안 적용·재검사·변경 파일 ZIP 생성 경로와 ZIP 내부 비교 증거 없음. |
| 원광 BE-3 | **미완료** | 실제 검사 ID/범위를 담은 PDF 생성·열람 증거 없음. |
| 원광 BE-4 | **미완료** | 승인·권한 확인 후 실제 PR URL을 반환하는 제품 경로/실행 증거 없음. |
| 원광 BE-5 | **미완료** | 크기별 검사 시간·요청 사용량·구간 성공/실패 측정 원자료 없음. |
| 민우 DB-1 | **부분 완료** | [PR #20 계약](https://github.com/sunhan2002-cyber/vibeguard/blob/6bdcde1/docs/week-02/db/data-contract.md)과 [연동 하네스](https://github.com/sunhan2002-cyber/vibeguard/blob/6bdcde1/docs/week-02/db/evidence/integration-check.txt)에 F1 ID·마커·기능·재검사·상태 조회가 있다. 독립 연동 27/27 통과. 다만 실제 `npm start` 제품 서버 연결과 실제 ZIP/PDF/PR 생성·조회는 없다. 하네스 산출물은 메타데이터 대역이다. |
| 민우 DB-2 | **완료(합성 입력 검증 범위)** | [코드·계약](https://github.com/sunhan2002-cyber/vibeguard/blob/6bdcde1/docs/week-02/db/data-contract.md)에 원본·조각 비저장, HMAC 및 로그 검색 범위가 명시되고 독립 DB 시험 14/14, 연동 검사 27/27 통과. AI 응답은 대역. 평범한 단어 형태의 비밀번호가 기능 이름에 있으면 가림이 놓칠 수 있다는 제한을 스스로 기록했으므로 운영 데이터까지 안전하다고 확대하지 않는다. |
| 민우 DB-3 | **부분 완료** | 상태 전이·재시도·만료 거부 및 정리 시험은 통과. AI **일부 구간 실패를 제품 백엔드가 구별하지 못하고** 산출물 HTTP 조회/만료 응답도 아직 없다. |
| 기훈 QA-1 | **부분 완료** | [PR #19 F1 화면/좌표](https://github.com/sunhan2002-cyber/vibeguard/blob/0cd29f6/docs/week-02/qa/evidence/qa1-f1.json), [FE 연결 하네스](https://github.com/sunhan2002-cyber/vibeguard/blob/0cd29f6/docs/week-02/qa/evidence/qa1-connect.json)가 실제 브라우저 이미지·뷰포트·관측 기능과 동일 위치 표시를 보여준다. 제품 검사 API/프론트가 같은 실행 ID로 연결된 것은 아니다. |
| 기훈 QA-2 | **부분 완료** | 격리·외부 요청 차단·긴 실행 시험은 제출됨. 독립 재실행 `node docs/week-02/qa/tools/run-qa.mjs`에서 **23/24**, `...run-qa.mjs f3`에서 **14/15**. 약 998,972바이트의 제한 아래 입력이 예상 `completed` 대신 `NOT_RESPONDING`으로 실패(약 8.8초). 큰 입력 경계 사례가 안정적으로 통과하지 않아 완료 아님. Node 22.23.2/Edge 159, 2026-12-27 재현. |
| 기훈 QA-3 | **완료(독립 브라우저 모듈 범위)** | [전후 비교 JSON](https://github.com/sunhan2002-cyber/vibeguard/blob/0cd29f6/docs/week-02/qa/evidence/qa3-compare.json)에서 F1 수정본의 `메모 추가` 유지, F2의 사라짐, 실행하지 않은 `전체 삭제`의 `unknown`을 분리. 독립 브라우저 시험 21/21 통과. **제품 재검사 API 연동은 I-2에서 별도 판정**한다. |
| 기훈 QA-4 | **부분 완료** | [OCR 비교](https://github.com/sunhan2002-cyber/vibeguard/blob/0cd29f6/docs/week-02/qa/evidence/qa4-ocr.json)에서 글자 정확도 약 93%, 입력 바이트 5,347→5,691(+6.4%)로 **절감 없음**을 정직하게 보고. 실제 모델 요청 사용량은 키 없이 측정하지 못했으므로 절감 효과를 주장할 수 없다. |

## 독립 실행과 증거의 한계

- 태환 PR 작업 트리에서 `npm --prefix frontend ci`, `npm --prefix frontend test` **12/12**, `npm --prefix frontend run build` **성공**, `npm --prefix backend test` **13/13**. UI의 W02 마커·재검사·산출물은 스텁 응답이다.
- 기훈 PR 작업 트리에서 `npm test --prefix preview`는 브라우저 실행 권한이 있는 환경에서 **21/21**. 제한된 샌드박스에서는 브라우저가 열리지 않아 이 결과로 판정하지 않았다. 같은 권한 환경의 `run-qa.mjs`에서 위 큰 입력 실패를 재현했다.
- 민우 PR 작업 트리에서 `npm test --prefix db` **14/14**, `node docs/week-02/db/tools/integration-check.mjs --qa ../vibeguard-review-qa --frontend ../vibeguard-review-fe` **27/27**. 실제 서버를 감싼 독립 하네스이며 제품 `npm start`에 DB가 연결된 것은 아니다. 통합 중 `MaxListenersExceededWarning`이 있었으나 종료 코드는 0이었다.
- 원광의 미제출은 **GitHub에서 확인된 2주차 제출물 부재**에 대한 판정이다. 사람의 작업 여부나 로컬 미공개 작업을 추정하지 않는다. 원격의 새 제출이 나오면 재검사한다.

## 통합 판정

| ID | 판정 | 이유 |
|---|---|---|
| I-1 | **부분 완료** | FE·QA·DB 각각의 이미지/마커/ID 연결 시험은 있으나 `main`의 F1 업로드→검사→실제 화면 문제 클릭이 하나의 실행으로 연결되지 않음. |
| I-2 | **부분 완료** | QA의 전후 비교와 FE의 스텁 보완 UI는 있으나 사용자 보완 목록을 제품 서버에 저장하고 실제 수정안을 재검사하지 못함. |
| I-3 | **미완료** | 실제 변경 ZIP, 동일 실행 PDF, 승인 후 PR 생성이 없음. |
| I-4 | **부분 완료** | 스텁과 일부 W01 오류는 있지만 E1별 제품 오류·부분 실패·성공 산출물 차단이 없음. |
| I-5 | **부분 완료** | 개별 테스트/빌드는 통과했지만 PR 미병합, BE W02 미제출, F1 제품 전체 흐름 미실행. 1주차 입력→A01/AI 회귀는 통합 결과에서 다시 실행해야 함. |

**전체 2주차 완료: 아님. 통합 시연 가능: 현재는 1주차 코드 검사와 W02 개별 모듈 시연까지만.** 제품 전체 시연이라고 안내하지 않는다.

## 최초 검수의 보완 메시지

**최신 지시는 [담당자별 통합 추가 과제](../integration/README.md)를 사용한다.**

아래 문구는 해당 팀원이 자기 AI에게 그대로 보낼 수 있는 범위 지시다. 타 담당 파일을 임의로 바꾸거나 스텁 성공을 제품 성공으로 보고하지 않는다.

### 태환

> VibeGuard W02-FE-01 PR #18 기준으로 FE-2/3/4를 보완해줘. 먼저 원광 API, 민우 DB 계약, 기훈 F1 이미지·좌표·ID를 확인하고 미합의 필드는 Issue에 선택지·추천·영향을 질문해줘. 실제 F1 검사 응답에서 같은 scanRunId/findingId의 마커·쉬운 설명을 열고 좌표가 없으면 마커 없이 목록으로 보여줘. `input:#memo-input`을 기능 목록에 포함하고, 사용자 보완 목록을 서버에 저장한 뒤 F2 재검사에서 `메모 추가` 사라짐을 표시해줘. 실제 ZIP/PDF/PR 응답을 연결하되 미구현이면 정확한 준비 이유를 보여줘. 각 FE-2~4에 실제 요청·응답, 화면 캡처, 테스트, 미완료를 보고해줘.

### 원광

> VibeGuard W02-BE-01 #15의 BE-1~5 제출물을 만들어줘. D3/D5와 docs/week-02/verification.md를 먼저 읽고 민우 PR #20의 ID·상태 계약, 태환 PR #18 UI, 기훈 PR #19 근거 형식을 대조해줘. E1 오류를 서로 다른 안정적 코드/쉬운 문구/재시도 가능 여부로 응답하고 일부 구간 실패를 문제 없음으로 바꾸지 마. F1 한 종류의 실제 수정→변경점→사용자 승인→재검사→변경 파일 ZIP과 같은 실행의 PDF를 만들고, 권한/동의가 있는 경우에만 PR URL을 반환해줘. 크기별 시간·요청 사용량·구간 성공/실패 원자료를 남겨줘. 기술적으로 막힌 정책은 #15에 선택지·추천·영향을 질문하되 독립 작업은 진행해줘. 코드, 계약, 실제 호출, ZIP/PDF 내용, 실패 재현과 미완료를 PR에 보고해줘.

### 민우

> VibeGuard W02-DB-01 PR #20에서 DB-1/3의 제품 연결을 보완해줘. 원광의 실제 서버에 DB 모듈을 연결해 동일 F1 실행의 검사·마커·기능 보완·재검사·산출물 상태를 조회해줘. 하네스의 가짜 ZIP/PDF/PR 메타데이터를 실제 산출물과 혼동하지 말고, 생성/조회/만료 HTTP 응답을 확인해줘. AI 일부 구간 실패를 partial로 기록하는 계약을 원광과 맞춰줘. D6/D9/D10의 확정안인 기록·지문 30일 자동 삭제 및 직접 삭제, ZIP/PDF 1시간 만료, AI 설명 이력 비저장을 적용하고, 합성 비밀값의 DB·로그 비노출 시험을 유지해줘. 각 DB ID의 실제 서버 호출·검색 결과·미완료를 보고해줘.

### 기훈

> VibeGuard W02-QA-01 PR #19의 QA-2/4를 보완해줘. Node 22.23.2/Edge 159에서 `node docs/week-02/qa/tools/run-qa.mjs f3`를 다시 실행하면 998,972바이트 제한 아래 입력이 NOT_RESPONDING으로 실패했다(14/15, 약 8.8초). 시간 제한/브라우저 종료/기대 상태를 점검하고 제한 아래·위·경계 입력의 반복 실행 원자료를 남겨줘. QA-1은 제품 F1 검사 결과와 태환 UI에서 같은 ID/위치로 열리는지 확인해줘. OCR은 현재 글자 정확도 약 93%, 바이트 +6.4%로 절감 근거가 없으니 실제 모델 요청량을 측정하기 전 절감이라고 쓰지 마. QA-3의 위험한 조작 미확인 판정을 유지해줘. 코드, 실행 로그, 캡처, 남은 한계를 PR에 보고해줘.

### 선한 후속

> D6·D9·D10은 모두 A로 확정됐다. 30일 기록 삭제·직접 삭제, 1시간 다운로드 만료, AI 설명 이력 비저장을 실제 제품에서 확인하고 I-1~I-5를 재판정해줘.
