# W02-FE-01 통합 보완 제출

기준은 main `38ac4e0`과 [기존 PR #18](https://github.com/sunhan2002-cyber/vibeguard/pull/18)이다. [Issue #14](https://github.com/sunhan2002-cyber/vibeguard/issues/14)와 [PR #21의 추가 과제](https://github.com/sunhan2002-cyber/vibeguard/blob/0efc66b/docs/week-02/integration/FE.md), [통합 검증 기준](https://github.com/sunhan2002-cyber/vibeguard/blob/0efc66b/docs/week-02/integration/README.md), [기존 검증 기준](https://github.com/sunhan2002-cyber/vibeguard/blob/38ac4e0/docs/week-02/verification.md)을 대조했다.

## 변경과 계약

- `workflow-contract.js`, `contract.js`는 실제 `inspectionId`를 실행 ID로 유지하고 같은 실행의 관측 좌표와 `findingId`만 연결한다. `input:#memo-input`을 포함하고 관측·사용자 출처, 제외, 목록 버전을 보존한다. 서로 다른 실행의 좌표와 이전 목록 버전의 비교 결과는 표시하지 않는다.
- `integration-api.js`, `live-workflow.js`, `workflow.js`는 #22의 기록 GET·DELETE, 버전 기반 목록 PUT, 수정안 제안·적용/취소, 산출물 POST와 다운로드를 연결한다. 새로고침 링크에는 실행 ID만 남는다. 원본을 재입력해 기존 실행에 맞는지는 서버가 검사하며, 이력에서 설명·원본을 복원하지 않는다.
- 수정은 사용자 선택으로만 요청한다. PR 화면은 저장소·대상 브랜치·파일 경로, 반환된 실제 차이, 재검사 실행을 보여 주고 별도 동의를 받는다. 승인하지 않거나 취소하면 생성 요청을 보내지 않는다. PR 실패와 기존 ZIP/PDF의 유효 상태는 따로 처리한다.
- `scan-errors.js`, `adapters.js`, `main.js`는 오류 코드와 서버가 준 `retryable`을 사용한다. 연결·응답 시간 초과와 부분 실패, ZIP/PDF 1시간 만료, 30일 기록 안내와 삭제 실패를 구분한다. 1주차 코드·파일·AI 검사와 기존 화면 순서, D2~D5의 범위를 유지했다.

계약은 [원광 API와 응답](https://github.com/sunhan2002-cyber/vibeguard/blob/412d213/docs/week-02/backend/delivery-contract.md), [기훈 좌표·이미지](https://github.com/sunhan2002-cyber/vibeguard/blob/51cf241/docs/week-02/qa/README.md), [민우 목록 버전·산출물](https://github.com/sunhan2002-cyber/vibeguard/blob/6bdcde1/docs/week-02/db/data-contract.md)을 기준으로 맞췄다. 세 브랜치는 원본 상태로 별도 로컬 후보 `d43cbd5`에서만 조합했다. PR #18의 변경 범위에는 프런트와 본 제출 문서만 포함된다.

## 판정과 실행 근거

| 번호 | 판정 | 실행 증거 및 남은 항목 |
|---|---|---|
| FE-추가-1 / FE-2·I-1 | 부분 완료 | Cloud의 제품 미리보기는 `BROWSER_EXITED`로 부분 실패했고 마커가 0개였다. 기훈의 실제 F1 캡처·좌표를 재생한 응답에서 데스크톱·390px 위치 오차 1px 이내, SCR01 같은 ID의 설명·영향·수정법·40번째 줄을 클릭 확인했다. 누락·추론·다른 실행 좌표 제외는 프런트 테스트에서 확인했다. 기훈과 제품 격리 Chromium을 실행할 수 있는 환경에서 다시 확인해야 한다. |
| FE-추가-2 / FE-3·I-2 | 부분 완료 | 재생한 기훈 관측을 실제 서버·DB에 저장했다. 입력칸을 표시하고 사용자 추가·제외, 관측 입력칸 이름 변경을 저장해 목록 1→2와 새로고침 보존을 확인했다. 구버전 PUT은 실제 409였다. 제품 미리보기에서 새 관측을 생성해 저장하는 종단 경로는 기훈·원광과 재확인해야 한다. |
| FE-추가-3 / FE-3·I-2 | 부분 완료 | 실제 HTTP 수정 취소 뒤 원본 유지, 새 수정 적용 뒤 실제 수정본·파일 차이와 저장된 목록 버전 판정을 확인했다. 기훈의 재생 근거에서 입력칸 유지와 위험한 전체 삭제 미확인을 검증했다. F2는 기훈의 기록을 사용한 별도 대역 응답에서 ‘메모 추가 사라짐’과 ‘전체 삭제 미확인’을 표시했다. 실제 F2를 비교 경로로 보낼 HTTP 계약과 요약 단계에서 볼 정확한 파일 변경점이 원광 쪽에 남아 있다. |
| FE-추가-4 / FE-4·I-3 | 부분 완료 | 재생 근거를 사용한 실제 서버가 생성한 ZIP을 열어 `index.html`과 서버 수정본을 비교했고, 실제 PDF를 열어 실행 ID를 확인했다. 확인 체크 없이 제출하거나 취소할 때 PR 요청은 0건이었다. 별도 승인 후 테스트 서버의 GitHub 미연결 응답 409와 기존 PDF 재다운로드를 확인했다. 원광과 쓰기 권한이 있는 별도 시험 저장소에서 실제 PR URL 및 무권한 HTTP 응답을 검증해야 한다. |
| FE-추가-5 / FE-4·I-3·I-4 | 부분 완료 | 시험 시계에서 생성 1시간 후 ZIP·PDF 다운로드가 모두 실제 410이었다. D6 직접 삭제는 #22가 실제 501 `RETENTION_STORE_NOT_READY`를 반환하고 곧바로 재조회 200이었다. 삭제 완료로 표시하지 않았다. DB 이력에 AI 요약 필드가 없고, 프런트 단위 테스트도 이력의 설명·조각 미복원을 확인했다. 민우의 연관 기록·HMAC 삭제 함수와 원광의 연결 후 30일 자동 삭제·직접 삭제를 다시 검증해야 한다. |
| FE-추가-6 / FE-1·FE-4·I-4·I-5 | 부분 완료 | 1주차 실서버 A01·미적용·키 없음, 빈 입력 미전송, 키보드·390px를 재확인했다. 실제 #22 HTTP 서버에 통제된 모델 응답을 주입해 키 무효·할당량·일시 제한·네트워크·시간 초과·5xx·응답 오류와 버튼을 대조했다. 프런트 빌드·테스트와 팀 후보 백엔드·DB 테스트를 실행했다. 제품 미리보기 종단 및 실제 유료 모델 성공은 아직 확인하지 않았다. |

화면 녹화에서는 코드 입력과 실제 파일 차이 텍스트를 가렸다. 네트워크 기록은 경로의 실행 ID를 치환하고 HTTP 메서드와 상태만 남겼다. 요청·응답 본문, 인증 헤더, 키, 원문은 포함하지 않았다. 용량이 큰 ZIP/PDF나 임시 DB는 제출하지 않는다.

## 재현 절차

팀 서버 후보는 `git worktree add --detach <후보> origin/main`에서 생성하고 `origin/feat/w02-db-01 origin/feat/w02-qa-01 origin/codex/w02-be-01`을 후보에서만 병합한다. `npm ci --prefix <후보>/backend` 후 한글 글꼴을 `VG_PDF_FONT`에 지정한다. 아래의 프런트·브라우저 명령은 검증한 브랜치 루트에서 실행한다.

- `npm --prefix frontend test` 및 `npm --prefix frontend run build`
- `VG_PDF_FONT=<한글글꼴> npm --prefix <후보>/backend test`, `npm --prefix <후보>/db test`, `npm --prefix <후보>/preview test`
- `VG_CANDIDATE=<후보> VG_FE_TEST_DIR=<임시폴더> VG_PORT=8765 node docs/week-02/frontend/integration-candidate.mjs`로 실제 미리보기 후보 실행
- 별도 포트에 같은 후보를 `VG_FE_REPLAY=1 VG_PORT=8769`와 다른 `VG_FE_TEST_DIR`로 실행하면 저장된 기훈 관측·통제된 모델 응답을 사용한다.
- 프런트는 실제 후보에 `npm --prefix frontend run preview -- --port 4173`, 재생 후보에 `VG_API_TARGET=http://127.0.0.1:8769 npm --prefix frontend run preview -- --port 4177`
- `VG_FE_REPLAY_URL=http://127.0.0.1:4177 VG_CANDIDATE=<후보> VG_FE_TEST_DIR=<재생 임시폴더> VG_FE_EVIDENCE=<증거폴더> PLAYWRIGHT_MODULE=<playwright-core/index.mjs> node docs/week-02/frontend/integration-browser.mjs`. 화면 녹화는 Playwright ffmpeg가 설치된 환경에서 `VG_FE_VIDEO=1`을 설정한다. ZIP/PDF 내용 확인에 `unzip`과 `pdftotext`를 쓴다.

## Issue #14 보고 초안

- PR [#18](https://github.com/sunhan2002-cyber/vibeguard/pull/18)의 통합 보완입니다. 실행·변경·의존 항목별 판정과 가린 증거는 본 문서에 있습니다.
- 계약 질문은 원광에게 두 가지입니다. 사용자 지정 F2를 기존 실행과 비교하는 엔드포인트와, 사용자가 적용을 선택하기 전에 파일 차이를 받는 응답을 제공할 수 있을까요? A안은 전후 파일을 받고 검증·적용 선택을 분리한 API로 비교와 차이를 제공합니다. B안은 기존 제안/적용 API에 승인 전 변경 조각과 사용자가 제공한 대체 수정본 비교 기능을 별도 옵션으로 추가합니다. 서버가 권한과 수정 동의를 혼동하지 않도록 A안을 추천합니다. 민우의 목록 버전 저장, 기훈의 미확인 판정, 태환의 화면과 선한의 승인 UX에 영향이 있습니다. 답변 전에는 기존 수정안 요약과 실제 적용 응답 표시, 테스트 응답의 F2 표시를 유지합니다.
- 30일·직접 삭제의 DB 함수는 민우와 원광이 [Issue #15의 기존 요청](https://github.com/sunhan2002-cyber/vibeguard/issues/15#issuecomment-8136018146)으로 확인 중입니다. 화면은 501 실패를 안내합니다. [W02-PM-01 #13](https://github.com/sunhan2002-cyber/vibeguard/issues/13)

## 증거 파일

- [제품 F1 미리보기 실패 안내](evidence/integration-product-preview-failed.png)
- [QA 근거 재생 1240px](evidence/integration-replay-marker-1240.png) · [390px](evidence/integration-replay-marker-390.png)
- [목록 저장 후 재조회](evidence/integration-features-reloaded.png) · [GitHub 미연결과 다운로드 유지](evidence/integration-delivery-no-github.png) · [E1 응답 오류](evidence/integration-e1-invalid-response.png)
- [화면 녹화](evidence/integration-flow.webm) · [가린 네트워크 기록](evidence/integration-network.json) · [브라우저 실행 결과](evidence/integration-browser-result.txt) · [빌드·테스트 요약](evidence/integration-verification.txt)

## 검수표 재대조

[검수표 `0efc66b`](https://github.com/sunhan2002-cyber/vibeguard/blob/0efc66b/docs/week-02/pm/integration-audit.md) 기준으로 main `38ac4e0`, 원격 PR #18의 이전 보완 `3caf3b1`, #19 `51cf241`, #20 `6bdcde1`, #22 `412d213`을 다시 확인했다. 입력칸·버전·E1 처리는 기존 코드와 실제 로컬 서버 재현으로 대조했고 이번 재검수에서는 제품 코드를 변경하지 않았다.

| 항목 | 재검수 결과 |
|---|---|
| FE-추가-1 · I-1 | **부분 완료**. Cloud 제품 F1에서 `BROWSER_EXITED`와 마커 0개를 다시 확인했다. QA가 기록한 실제 이미지·좌표를 재생해 1240px·390px에서 오차 1px 이내, SCR01의 ID와 40줄을 확인했다. |
| FE-추가-2 · I-2 | **부분 완료**. QA 관측 재생 입력에서 실제 서버·DB의 입력칸 수정, 사용자 추가·제외, 목록 버전 2 저장과 새로고침 후 복원, 버전 1의 409를 재검증했다. 실제 새 관측 실행은 FE-추가-1의 환경 한계가 남았다. |
| FE-추가-3 · I-2 | **부분 완료**. 실제 취소 요청에서 원본이 그대로였고, 적용 후 목록 버전 2 기준 새 메모 입력칸 유지·전체 삭제 미확인을 확인했다. F2 사라짐은 QA 기록을 대역 응답으로 표시했다. |
| FE-추가-4 · I-3 | **부분 완료**. ZIP·PDF 열람과 비교를 다시 통과했다. GitHub 권한 응답만 통제해 403을 반환했을 때 실제 #22 API가 409 `GITHUB_PERMISSION_DENIED`를 반환했다. 화면은 권한 부족을 안내했고 PR 링크는 없었다. 별도 승인 전과 취소 시에는 생성 요청이 없었고, 권한 확인은 GET 1건이었다. 기존 ZIP·PDF는 다시 내려받을 수 있었다. 실제 GitHub 계정으로 PR을 생성하는 시험은 남아 있다. |
| FE-추가-5 · I-3·I-4 | **부분 완료**. ZIP·PDF 1시간 만료의 410, 직접 삭제의 501과 이후 조회 200, 이력에서 AI 설명 미복원을 재확인했다. 실제 삭제·자동 삭제는 민우·원광의 의존 작업을 기다린다. |
| FE-추가-6 · I-4·I-5 | **부분 완료**. 프런트 14건과 프로덕션 빌드를 다시 통과했다. 통제된 OpenAI 응답과 실제 API를 연결해 잔액 부족·일시 제한·키 오류·연결·시간 초과·5xx·잘못된 응답·부분 실패를 확인했다. 기존 회귀와 실제 유료 모델·격리 브라우저 관련 한계는 위 검증 기록을 따른다. |

재현은 위 후보 실행과 브라우저 명령에 `VG_FE_TEST_GITHUB_DENIED=1`을 함께 추가한다. 이 모드는 외부 네트워크를 호출하지 않는다. 권한을 읽는 GET만 대역 처리하고 다른 요청은 즉시 중단한다. 실제 제품·DB 실행 및 QA 캡처 재생·OpenAI/GitHub 대역을 로그에서 구별한다.

[권한 거부 화면](evidence/integration-delivery-permission-denied.png) · [재검수 실행·빌드 기록](evidence/integration-review-result.txt) · [가린 재검수 네트워크 기록](evidence/integration-review-network.json)

**Issue #14 추가 보고 초안**

기존 PR #18의 `3caf3b1`에서 이미 수정한 입력칸·기능 목록 버전·E1 안내는 중복 수정하지 않았습니다. 검수표에 맞춰 재실행했고, 기존 GitHub 미연결 시험에 별도로 권한 거부를 추가했습니다. 통제된 GitHub 403에서 실제 API가 409 `GITHUB_PERMISSION_DENIED`를 반환했고 권한이 없는 상태에서 생성 요청은 없었습니다. ZIP·PDF는 그대로 내려받았습니다. 프런트 14건과 빌드는 재실행해 통과했습니다. 제품 F1 격리 환경, F2 비교 요청, 실제 저장소 PR과 D6 기록 삭제는 기존 의존 작업입니다. 계약 질문과 영향·추천안은 위 보고에 유지했습니다. [PR #18](https://github.com/sunhan2002-cyber/vibeguard/pull/18) · [기획 #13](https://github.com/sunhan2002-cyber/vibeguard/issues/13)
