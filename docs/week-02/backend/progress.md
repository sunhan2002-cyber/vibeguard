# W02-BE-01 백엔드 진행 기록

## 실제 브라우저 재검증

실행 권한을 확보한 환경에서 `node backend/live-integration-smoke.js`를 재실행했다. #19·#20 파일을 임시로 조합한 후보에서 실제 제품 검사 API → 격리 브라우저 → DB 조회 → PNG 다운로드가 성공했다. 결과는 `completed`, `stored: true`, 발견 규칙 `A01`·`SCR01`, 마커 2개, DB 발견 ID와 마커 ID 일치, PNG HTTP 200·17,659바이트였다. 이전 `BROWSER_NOT_RESPONDING`은 제한된 실행 환경에서 관측한 결과이며 실제 브라우저 성공 근거로 이 재검증을 추가한다. main 병합 후 통합·두 실행 혼입 시험과 나머지 항목은 계속 미완료다.

기준: `main` 38ac4e0, Issue #15, PR #18(화면), #19(미리보기), #20(DB), #21(통합 결정). 각 PR은 이 작업을 시작할 때 미병합이었다. 서버 코드인 `backend/`만 수정했다. 작업 순서와 계약 예시는 [Issue #15 댓글](https://github.com/sunhan2002-cyber/vibeguard/issues/15#issuecomment-8135342571)에 공유했다.

## 지금 실행되는 계약

`POST /api/ai/inspections`는 기존 `{ "code": "..." }` 요청을 유지한다. 정상 응답에 `workflow.scanRunId = inspectionId`를 더했다. 여러 AI 구간 중 일부가 실패하면 HTTP 200, `status: "partial"`, `parts[]`의 실패 이유, 성공한 구간의 발견만 돌려준다. `aiCoverage.analyzedParts`와 `totalParts`를 구분하고 `aiSummary`에 미확인 범위를 적는다. 이 응답으로 성공 파일을 발급하는 경로는 아직 없다.

AI 호출 오류 응답에는 `inspectionId`, `status: "failed"`, `error.code/message/retryable/attempts`가 있다. 코드: `OPENAI_KEY_MISSING`, `OPENAI_KEY_INVALID`, `OPENAI_QUOTA_EXCEEDED`, `OPENAI_TEMPORARY_RATE_LIMIT`, `OPENAI_NETWORK_ERROR`, `OPENAI_TIMEOUT`, `OPENAI_UPSTREAM_ERROR`, `OPENAI_BAD_RESPONSE`, `AI_PLAIN_LANGUAGE_FAILED`, `AI_INPUT_TOO_LARGE`. 네트워크·시간 초과·일시 429·5xx만 최대 두 번 시도하며 100ms 대기 후 재시도한다. 영구 오류는 다시 호출하지 않는다. 요청·응답 본문과 키는 로그에 기록하지 않는다.

`metrics`에는 `elapsedMs`, `requestCount`, `succeededParts`, `failedParts`, `inputTokens`, `outputTokens`가 있다. 모델 응답에 사용량이 하나라도 없으면 토큰은 `null`이다. 실제 사용량을 추정하지 않는다. 이 값은 현재 응답에만 있으며 DB 저장은 아직 연결 전이다.

`POST /api/corrections/propose`는 `{ "code": "..." }`를 받고 통제 가능한 A01 한 건에서만 `diff`, 10분 만료 `proposalToken`, `userApprovalRequired: true`를 반환한다. 현재는 이미지의 SVG 데이터 주소에 `<text>`가 정확히 한 개 있고 안전한 설명을 추출할 수 있을 때만 수정안을 낸다. 그 밖은 `CORRECTION_NOT_AVAILABLE`이다. `POST /api/corrections/apply`는 같은 코드·토큰과 `approved: true`를 요구한다. 승인하지 않았거나 코드가 바뀌면 수정본을 반환하지 않는다. 승인 뒤에만 `correctedCode`, 전후 A01 결과를 준다. 원본·수정본·토큰은 서버에 저장하지 않는다. 브라우저 기능 유지 검사는 아직 연결되지 않아 `verification.performed: false`다. 이것은 ZIP/PDF를 발급할 수 있는 완료 검증이 아니다.

`VG_DB_PATH`, `VG_FINGERPRINT_KEY`, `VG_FINGERPRINT_KEY_ID`를 설정하고 #19·#20의 모듈이 존재하면 시작 시 두 모듈을 읽어 검사 API에 연결한다. 검사 응답의 `workflow.scanRunId`, 마커의 `findingId`, `GET /api/scan-runs/:id`, `GET /api/previews/:id.png`, `PUT /api/scan-runs/:id/features`를 제공한다. 미리보기는 동시에 최대 3건만 실행한다. 이미지는 서버 메모리에만 두고 15분 뒤 제거한다. 설정이나 모듈이 없으면 기존 독립 검사 API가 그대로 실행된다. DB 어댑터가 AI 부분 실패 저장을 아직 지원하지 않으므로 해당 응답은 `stored: false`, `storageReason: PARTIAL_STORE_PENDING`으로 표시한다.

## 재현과 근거

`cd backend && npm test`는 통합 후보에서 21개 통과(미리보기 1건은 대역). 기존 A01/AI 검사 13개와 새 오류·부분 실패 3개, 새 실패 HTTP 응답 시험 1개, 수정안 시험 3개, 통합 계약 시험 1개다. OpenAI 실패 분류 시험은 대역 응답을 사용하므로 실제 계정의 키·잔액·토큰 사용량 증거가 아니다. `server.test.js`는 실제 로컬 HTTP로 정상/입력 오류/실패 응답을 호출하며, 실패 응답에 실행 ID와 비밀값 비노출을 확인한다. `node smoke.js`는 정상 A01과 오류 입력을 실제 로컬 HTTP로 확인한다.

팀 모듈 임시 파일을 제거한 현재 브랜치에서는 같은 명령으로 **20개 통과·1개 건너뜀**이다. 건너뛴 건은 #19·#20 모듈이 실제 병합되면 자동으로 실행되는 통합 계약 시험이다.

PR #19의 F1 HTML을 별도로 읽어 수정 함수에 넣은 실제 실행에서는 3,918바이트 원본에서 `alt="이번 주 회의는 수요일 3시"` 한 곳을 추가했다. A01 1건 → 0건, 코드의 `id="add-memo"` 보존을 확인했다. 이것은 화면 동작 비교가 아니며 기능 유지 판정은 하지 않았다.

#19·#20의 **미병합 파일을 로컬에 임시로 가져온 통합 후보**에서는 실제 HTTP로 F1을 검사해 DB 조회의 실행 ID 일치를 확인했다. 실제 미리보기 결과는 `BROWSER_NOT_RESPONDING`이어서 상태는 `partial`, 이미지·마커는 없었다. 같은 후보에서 대역 미리보기를 사용한 HTTP 시험에서는 `stored: true`, A01 마커의 발견 ID 일치, 이미지 200(`image/png`), 기능 목록 버전 1→2가 확인됐다. 이는 브라우저 실제 관측 성공 증거가 아니다.

미리보기에서 이미지가 있어도 관측이 일부만 끝난 경우를 대역으로 추가 시험했다. 서버가 완료로 저장하지 않고 응답과 DB 조회 모두 `partial`로 반환했다. 관측이 덜 끝난 기능 목록은 저장하지 않는 보수적 처리다.

## 완료 상태

| 항목 | 현재 판정 | 근거와 남은 일 |
|---|---|---|
| BE-추가-1 · I-1 | 부분 완료 | 미병합 통합 후보에서 DB·응답 ID 연결 확인, 대역 마커 확인. 실제 브라우저는 이 환경에서 응답 없음. main 제품 통합 전 |
| BE-추가-2 · I-4 | 부분 완료 | 오류 분류·제한 재시도·partial 자동 시험. E1 실제 서버 통합 호출 전 |
| BE-추가-3 · I-2 | 부분 완료 | F1 A01 수정 제안·승인·전후 A01 재검사 확인. 기능 목록 저장·브라우저 비교·F2 판정 전 |
| BE-추가-4 · I-3 | 미완료 | 승인된 ZIP/PDF 생성 전 |
| BE-추가-5 · I-3 | 미완료 | 별도 권한·승인 후 PR 경로 전 |
| BE-추가-6 · I-5 | 미완료 | #20의 30일 삭제·1시간 만료를 서버에 연결 전 |
| BE-추가-7 · I-5 | 부분 완료 | 측정 필드 추가·기존 시험 통과. F1 크기별 실측, 실제 토큰 사용량 전 |

현재 결과는 통합 완료나 시연 완료를 의미하지 않는다. DB 내부 구현, 브라우저 실행, 화면 파일은 수정하지 않았다.
