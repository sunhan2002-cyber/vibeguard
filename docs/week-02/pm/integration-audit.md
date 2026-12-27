# 김선한 2주차 통합 검수 · 2026-12-28 한국 시간

**전체 통합 미완료.** 현재 제품에서 파일을 올려 기본 규칙과 실제 OpenAI 검사를 시연할 수 있다. 화면 마커와 기능 비교는 검증용 서버에서만 확인했다. 제품 서버에 미리보기·저장·재검사·전달 경로를 연결하는 일이 우선이다.

[최초 검수](review.md) · [추가 과제](../integration/PM.md) · [개인 19개 및 추가 29개 판정·보완 요청](recheck.md) · [정책](../../decisions.md)

| 김선한 과제 | 판정 | 이번에 확인한 내용 | 다음 확인 조건 |
|---|---|---|---|
| PM-추가-1 | 완료 | 아래 8개 계약 대조와 불일치별 담당·재현 방법 작성 | #15에서 실제 예시가 오면 제안과 대조. 현재 팀 합의는 미확인 |
| PM-추가-2 | 부분 완료 | 메모 2→3개, 파일 업로드, 마커 설명 검토, F2 비교 | 제품 검사에서 같은 마커를 클릭하고 보완 목록으로 재검사 |
| PM-추가-3 | 부분 완료 | D6·D9·D10, E1 아홉 상황의 응답·화면·재시도 대조 | 직접 삭제·파일 만료·실제 산출물 및 PR 승인·거절을 제품에서 재검증 |
| PM-추가-4 | 완료 | [48개 항목 판정과 AI 보완 문구](recheck.md) 작성 | 각 PR 변경 시 해당 번호 갱신 |
| PM-추가-5 | 부분 완료 | 격리 후보에 변경 적용, 빌드·실행 및 I-1~5 판정 | 기훈과 동일한 제품 후보에서 공동 확인한 뒤 병합된 main으로 재실행 |

## 검수 대상

[main 38ac4e0](https://github.com/sunhan2002-cyber/vibeguard/commit/38ac4e0) 기준으로 [#18 태환 7cedefa](https://github.com/sunhan2002-cyber/vibeguard/pull/18), [#19 기훈 0cd29f6](https://github.com/sunhan2002-cyber/vibeguard/pull/19), [#20 민우 6bdcde1](https://github.com/sunhan2002-cyber/vibeguard/pull/20), [#21 선한 cc1781b](https://github.com/sunhan2002-cyber/vibeguard/pull/21)를 확인했다. 모두 열려 있었고 [#15](https://github.com/sunhan2002-cyber/vibeguard/issues/15)에 민우의 요청과 과제 지시 외에 원광의 2주차 응답 예시·PR은 없었다.

별도 작업 폴더에서 cc1781b 위에 #18 → #19 → #20 순서로 각 변경을 적용했다. 충돌 0건. 로컬 Git 트리는 `bdcce0dda10d467b141ee3aa73ae2da6681f61d9`다. 팀 공동 후보 커밋과 병합 후 커밋은 아직 없다. PM 검증 도구는 이 트리 위에서 별도로 실행했다. Windows, Node 22.23.2, Edge 159.0.4402.78, Vite 6.4.6을 사용했다. JSON의 시각은 UTC다.

## PM-추가-1 · 계약 대조

[제품 서버](https://github.com/sunhan2002-cyber/vibeguard/blob/38ac4e0/backend/server.js) · [화면 변환](https://github.com/sunhan2002-cyber/vibeguard/blob/7cedefa/frontend/src/workflow-contract.js) · [기훈의 확인용 서버](https://github.com/sunhan2002-cyber/vibeguard/blob/0cd29f6/docs/week-02/qa/tools/connect-check.mjs) · [DB 연결](https://github.com/sunhan2002-cyber/vibeguard/blob/6bdcde1/db/attach.js) · [DB 저장·조회](https://github.com/sunhan2002-cyber/vibeguard/blob/6bdcde1/db/store.js)

현재 제품 API는 GET /api/ai/status와 POST /api/inspections, POST /api/ai/inspections이며 검사 입력은 `{code}`다. 아래 재확인 방법은 #15에서 조율할 제안이다. 팀장 확정 범위는 D1~5·D7 및 D6·D9·D10의 정책이다.

| 항목 | 구현 대조와 불일치 | 담당자와 재확인 방법 |
|---|---|---|
| 실행 | #18은 inspectionId와 workflow.scanRunId가 같아야 읽는다. #19·20은 이 형태를 지원한다. 제품 성공 응답에 workflow가 없고 오류에는 실행 ID가 없다. | 원광·민우가 F1 두 건과 실패 한 건을 보내 응답·저장·재조회에서 실행이 섞이지 않는지 대조 |
| 발견 | #19는 A01과 SCR01에 실행별 findingId를 부여한다. #18은 같은 ID만 연결하고 #20은 타 실행 ID를 거부한다. 제품 규칙 검사는 F1에서 A01만 반환한다. | 원광·기훈·태환이 SCR01 클릭 후 같은 문제 ID와 40줄로 이동하는지 확인 |
| 이미지 | #19는 원본 크기와 픽셀 좌표를 준다. #18은 동일 출처 이미지 URL과 관측 근거가 필요하다. #20은 이미지 대신 위치를 저장하며 이미지 없는 재조회는 expired다. | 원광이 유효한 이미지 경로를 제공하고 태환·기훈이 1240/390px 및 만료 화면에서 위치와 마커 수를 확인 |
| 기능 목록 | #19 관측 9개 중 #18이 input을 누락한다. #20은 featureListVersion과 저장 시 baseVersion을 사용한다. #18의 변환 결과는 버전을 보존하지 않는다. | 태환·민우·원광이 input 포함, 추가·수정·제외 저장, 새로고침, 낡은 버전 거절 순으로 확인 |
| 수정·승인 | #18은 proposalId와 diff가 있어야 표시한다. #20은 diff를 저장하지 않으며 PR에 userConfirmed를 요구한다. 제품 적용·권한 확인 API가 없다. | 원광·태환이 현재 실행에서만 차이를 전달하고 적용 취소, 별도 PR 승인 취소, 무권한의 생성 0건을 확인 |
| 재검사 | #20은 previousScanRunId와 retryOfScanRunId를 구분한다. #18은 이전·이후 ID가 서로 달라야 비교를 읽는다. 제품 요청은 코드만 전송한다. | 원광·태환·민우·기훈이 F1 수정본과 F2를 같은 기능 버전으로 검사하고 원본 없는 비교는 미확인으로 표시 |
| 실패 | #18은 일시 제한과 잔액 부족을 구별할 문구가 있다. 제품은 둘 다 같은 코드를 보낸다. #20은 성공·실패 구간 저장을 지원하지만 제품은 한 구간 실패 때 전체 오류를 반환한다. | 원광이 실패 구간과 재시도 가능 여부를 반환하고 태환·민우가 아래 E1 화면·저장 상태를 대조 |
| 산출물 | #20은 상태·만료와 /api/artifacts/ 주소를 만들 수 있다. #18은 완료 URL을 읽지만 제품에 생성·다운로드 경로가 없다. | 원광·민우·태환이 같은 실행 ZIP·PDF를 열고 승인한 PR의 실제 변경과 만료 후 재접근을 대조 |

## PM-추가-2 · 직접 사용한 결과

1. [F1 메모판](evidence/memo.png)에서 입력칸에 ‘발표 준비’를 쓰고 메모 추가 버튼 중앙을 클릭했다. 기존 두 항목을 유지한 채 끝에 한 건이 추가돼 3개로 바뀌었다.
2. [제품 실행 기록](evidence/browser.json)에서 F1-memo.html 3,831바이트를 실제 파일 입력으로 올렸다. 기본 규칙 결과 A01은 36번째 줄이었다. 실제 OpenAI 모드에서 A01·AI01 표시를 확인했다. [제품 미리보기](evidence/product-preview.png)는 이미지 미연결 안내와 마커 0개였다.
3. [확인용 서버에서의 마커](evidence/qa1-ui-marker.png) 2번을 클릭했다. SCR01의 위치는 원본 1280×800에서 (759,317)이다. 1240px와 390px 모두 공지 영역 안에 표시됐다. [클릭·ID 대조 14건](evidence/qa1-connect.json)과 [전후 화면](evidence/qa3-ui-review.png)을 확인했다. F2는 메모 추가 사라짐, 순서 바꾸기 유지, 전체 삭제 미확인이다. 새 메모 입력칸은 화면 목록에 나오지 않았다.
4. **문구 검수**. 문제·영향·해결 방법이 일반 문장으로 표시된다. ‘다른 요소’의 대상을 화면에서 실제로 확인한 경우에는 다음처럼 안내하는 편이 더 명확하다. “새 공지 2건이 ‘순서 바꾸기’ 버튼 위를 가려요. 가운데를 눌러도 메모 순서가 바뀌지 않아요. 공지를 버튼 위쪽 빈 공간으로 옮겨 주세요.” 이 문구는 PM 제안이다.

첫 실행은 검증 폴더로 패치를 적용할 때 예제 줄바꿈이 CRLF로 바뀌어 13/14였다. 확인 도구의 수정본 문자열 비교와 브라우저 입력이 달라졌다. 예제를 저장소의 LF 바이트로 복원하니 14/14였다. 처음의 미확인 결과는 제품 결함으로 집계하지 않았다.

## PM-추가-3 · 보관·실패·전달

[정책 시험 원자료](evidence/policy.json) · [민우의 비저장 시험](https://github.com/sunhan2002-cyber/vibeguard/blob/6bdcde1/docs/week-02/db/tools/integration-check.mjs)

- **D6 미완료**. DB 시험 시계를 30일 직전·30일·31일로 이동했다. 원본 검사와 재검사 기록이 계속 조회됐다. 직접 삭제와 자동 정리 경로도 없다. 지문 삭제를 확인할 수 없다.
- **D9 부분 완료**. 시험에서만 ZIP·PDF에 각각 3,600,000ms를 지정했다. 두 메타데이터 모두 59분 59초에 ready, 1시간에 정리 전 ARTIFACT_EXPIRED였다. 호출자가 다른 유효기간을 지정할 수 있다. 제품의 파일 생성·다운로드 차단은 미구현이다.
- **D10 부분 완료**. DB 연결 시험에서 합성 AI 응답에 포함한 표지·비밀값·원본 표지가 DB 파일·서버 로그·조회 결과에 0건이었다. 제품 이력은 미연결이고 이번 실제 AI 응답 본문은 증거에 보관하지 않았다.
- **산출물·PR 미완료**. DB 시험에서 미적용·미재검사·미승인 요청은 거부됐다. 실제 ZIP 내부와 PDF 내용, 권한 거절·취소 및 승인 후 제품이 만든 PR URL은 확인 불가다. 팀 과제 PR은 제품이 생성한 PR로 세지 않았다.

E1은 외부 서비스 응답만 통제하고 실제 분석 함수, HTTP 서버 및 빌드된 화면을 사용했다. 9건 모두 응답에 해당하는 문구가 표시됐다. 실패 응답에 실행 ID와 서버의 재시도 가능 여부가 없었다. 아래 버튼은 프론트가 결정했다.

| 주입한 원인 | HTTP·서버 코드 | 다시 시도 | 판정 |
|---|---|---|---|
| 키 누락 / 무효 | 503 OPENAI_KEY_MISSING / 502 OPENAI_KEY_INVALID | 둘 다 없음 | 구분됨 |
| 잔액 부족 / 일시 제한 | 둘 다 503 OPENAI_RATE_LIMITED | 둘 다 없음 | 구분 실패. 일시 제한에 재시도 필요 |
| 연결 끊김 / 시간 초과 / 외부 503 | 모두 502 OPENAI_UNAVAILABLE | 모두 표시 | 원인 구분 실패 |
| 잘못된 응답 | 502 OPENAI_BAD_RESPONSE | 없음 | 구분됨 |
| 두 구간 중 한 구간 실패 | 502 OPENAI_UNAVAILABLE | 표시 | partial·성공 구간 누락 |

### 실제 입력 토큰 대조

[기훈의 OCR 정확도·오인식](https://github.com/sunhan2002-cyber/vibeguard/blob/0cd29f6/docs/week-02/qa/evidence/qa4-ocr.json) · [PM이 측정한 실제 사용량](evidence/usage.json)

팀 F1 첫 화면 1280×800, 같은 모델·지시·분석 형식으로 첫 분석 요청을 각 1회 보냈다. 모두 HTTP 200 및 completed였다. 후속 쉬운 말 변환 비용은 제외했다.

| 입력 | 요청 바이트 | 입력 토큰 | 출력 토큰 |
|---|---:|---:|---:|
| 코드 | 5,347 | 1,485 | 222 |
| 코드와 OCR 글자 | 5,691 | 1,558 | 233 |
| 코드와 화면 이미지 | 29,014 | 2,686 | 215 |

OCR 추가는 코드 단독보다 73토큰 증가(+4.9%), 이미지 첨부보다 1,128토큰 감소(−42.0%)였다. 글자 정확도 93%이고 공지와 삭제 문구가 오인식됐다. 배치·가림 문제의 관측에는 브라우저 근거를 유지한다. 한 화면에서 얻은 차이를 서비스 전체 절감률로 쓰지 않는다.

## PM-추가-5 · 통합 판정과 재현

| ID | 판정 | 가능한 시연과 남은 일 |
|---|---|---|
| I-1 | 부분 완료 | 코드와 AI 검사 가능. 원광이 제품 서버에 기훈의 화면 근거를 연결하고 태환·민우가 클릭과 재조회를 확인 |
| I-2 | 부분 완료 | 독립 비교 가능. 원광·민우·태환이 목록 저장부터 적용·거부까지 연결하고 기훈이 F2 재실행 |
| I-3 | 미완료 | 원광이 산출물 생성과 승인 API를 제출한 후 민우·태환이 만료·제공을 시험 |
| I-4 | 부분 완료 | 원광이 오류를 세분화하고 태환·민우가 동일 E1으로 재시도와 부분 상태 확인 |
| I-5 | 부분 완료 | 로컬 적용·빌드·기본 검사·AI 성공. 기훈의 F3 실패와 제품 DB 연결, 공동 후보 및 병합 후 검증이 남음 |

검수 복사본에서만 실행한다. QA·DB 도구는 자체 증거 파일을 갱신한다. 아래 PM 도구는 #18~20과 이 문서의 PM 파일이 모두 있는 폴더에서 실행한다. 브라우저 시험은 Edge 또는 Chrome이 필요하다. --live-ai 항목은 설정된 OpenAI 계정으로 합성 자료를 전송하며 사용량이 발생한다. 로컬 시험만 할 때는 pm-browser의 옵션을 빼고 pm-usage를 건너뛴다.

| 저장소 루트에서 실행 | 결과 |
|---|---|
| `npm --prefix frontend ci --no-audit --no-fund` 및 `npm run build --prefix frontend` | Vite 빌드 성공 |
| `npm test --prefix frontend`, `npm test --prefix backend`, `npm test --prefix db`, `npm test --prefix preview` | 각각 12/12, 13/13, 14/14, 21/21 |
| `node docs/week-02/qa/tools/run-qa.mjs` | 23/24. [F3 원자료](evidence/f3.json)에서 998,972바이트는 10,315ms 후 partial, 개수 세기 NOT_RESPONDING. 한도 초과는 정상 거부 |
| `node docs/week-02/qa/tools/connect-check.mjs --frontend frontend --source bdcce0d` | 원본 LF에서 14/14. 입력칸은 시험 통과 대상에서 빠짐 |
| `node docs/week-02/db/tools/integration-check.mjs --frontend .` | 27/27. DB 대조 10개 중 화면 변환 9개. 시험 중 MaxListenersExceededWarning 발생. 파일과 PR 주소는 대역 |
| `node docs/week-02/pm/pm-browser.mjs --live-ai` | [제품·메모판 시험](pm-browser.mjs) |
| `node docs/week-02/pm/pm-policy.mjs` | [E1 및 시계 시험](pm-policy.mjs) |
| `node docs/week-02/pm/pm-usage.mjs --live-ai` | [F1 사용량 비교](pm-usage.mjs) |

다음 검수에서는 #15 제출 SHA, 기훈과 공유한 후보 SHA, 병합된 main SHA를 각각 기록하고 위 표의 실행 근거를 새로 남긴다.
