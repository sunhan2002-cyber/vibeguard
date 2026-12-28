# 수정·재검사·전달 계약

이 문서는 기존 진행 기록보다 우선하는 최신 구현 설명이다. #19의 `preview/`, #20의 `db/`가 있는 통합 후보에서 검증했다. 팀 모듈 자체는 이 PR에 복제하거나 수정하지 않는다. Node 24, `npm ci --prefix backend`가 필요하다. `VG_DB_PATH`, `VG_FINGERPRINT_KEY`(32바이트 이상), `VG_FINGERPRINT_KEY_ID`를 설정해 `npm start --prefix backend`로 실행한다. 원본은 요청 처리 중 메모리에만 사용한다.

## 호출 순서

1. `POST /api/inspections` `{code}` → `inspectionId`, `workflow.features` 등. 실행 ID는 검사 전에 생성하고 오류 기록에도 사용한다. `previousScanRunId`, `retryOfScanRunId` 선택 필드를 전달할 수 있다. AI 부분 실패도 성공/실패 구간을 실제 저장한다.
2. `PUT /api/scan-runs/:id/features` `{baseVersion, features}` → 새 `featureListVersion`. 관측한 항목을 빼는 대신 `excluded`를 사용한다.
3. `POST /api/corrections/propose` `{scanRunId, code}` → `proposalId`, `diff`, `proposalToken`. 최근 검사한 동일 입력만 허용한다. 설명문을 추출할 수 있는 SVG 이미지 한 개만 처리하며, 팀 F1의 정확히 알려진 공지 CSS가 있으면 해당 배치도 수정안에 명시한다. 임의 앱 전체 수정은 지원하지 않는다.
4. `POST /api/corrections/apply` `{proposalId, code, approved}` → 거절 시 수정본 미전달. 승인 시 새 실행의 실제 검사와 기능 전후 비교, 수정 코드 반환. 원본·수정본은 DB에 저장하지 않는다. 기능 보완 목록의 최신 버전을 저장하고 그 버전으로 비교한다.
5. `POST /api/artifacts` `{proposalId, code, type: "zip" | "pdf"}` → 실제 산출물 URL. 적용한 수정안과 완료된 실제 재검사·기능 비교가 필요하다. 사라짐이나 설명되지 않은 미확인은 생성 차단. 삭제·결제처럼 정책상 실행하지 않은 항목은 보고서에 미확인으로 기록한다.
6. `GET /api/artifacts/:id` → ZIP 또는 PDF. 메모리로만 보관하고 생성 후 1시간에 다운로드 차단(410). 서버 재시작 시 파일은 사라지며 다시 생성하려면 입력을 다시 제공해야 한다. ZIP 내부 파일명은 `index.html`이다.
7. PR 요청은 같은 주소에서 `{type:"pr", proposalId, code, approved:true, repository:"owner/name", baseBranch:"main", path:"index.html"}`. `VG_GITHUB_TOKEN`이 있어야 하며 저장소 쓰기 권한 확인 후 별도 브랜치와 초안 PR을 만든다. 대상 파일이 없는 저장소에는 생성하지 않는다. 승인 없음·무권한·검증 보류는 PR을 만들지 않는다. PR 실패는 이미 유효한 ZIP/PDF를 지우지 않는다.

PDF는 맑은 고딕을 기본 사용한다. 다른 OS는 `VG_PDF_FONT`로 한글 지원 TrueType 폰트를 지정한다. 제목은 `VibeGuard 점검 결과`, 실제 실행 ID·범위·위치·심각도·수정 상태·미확인을 담고 점수·인증을 표시하지 않는다. AI 설명 본문은 이력·PDF에 저장하지 않고 결과 메타데이터만 쓴다.

## 실제 검증

`node backend/live-integration-smoke.js`는 합성 F1으로 실제 HTTP와 실제 격리 브라우저를 사용한다. 제한된 실행 환경에서는 브라우저가 시작되지 않을 수 있다. 권한을 확보한 Windows 환경에서 확인한 결과:

- 검사 `completed`, 저장 성공, A01·SCR01, 실제 마커 2개와 DB 발견 ID 일치, PNG 200(17,659바이트).
- 승인 후 재검사 `completed`. 메모 추가·입력칸 유지, 순서 바꾸기는 `NOW_WORKS`, 전체 삭제는 `RISKY_ACTION` 미확인.
- 실제 ZIP 1,880바이트, PDF 약 21KB, 다운로드 200. ZIP 내용은 압축 해제 후 변경 코드와 동일함을 자동 시험한다. PDF는 PyMuPDF로 열어 한글·검사 ID·범위·미확인 표시를 렌더링 대조했다.
- 시험 시계로 59분 59초에 200, 1시간에 410. 정리 작업 전에도 차단된다.
- F1 수정본 → F2 실제 브라우저 비교에서 `button:#add-memo`는 `removed`.
- 승인 없는 PR은 외부 요청 0건, 쓰기 권한 없는 PR은 권한 조회 이후 쓰기 요청 0건 자동 시험.

## 실제 확인이 남은 부분

`node backend/measure.js`의 실제 HTTP 기본 규칙 검사 측정: 3,838바이트 27.16ms, 33,838바이트 8.11ms, 303,838바이트 9.42ms. 각 1회 측정이며 첫 요청에는 초기화 비용이 포함된다. 모두 성공 구간 1·실패 0·발견 1건. 모델 호출은 0이므로 토큰은 미측정(`null`)이다. 이 수치는 브라우저나 모델 전체 성능을 나타내지 않는다.

실제 PR 생성용 저장소와 명시적 변경 승인은 사용자에게 요청한 상태다. 모델의 실제 유료 호출·사용량은 키 제공 여부에 따라 별도 검증해야 하며 대역 토큰을 실사용으로 보고하지 않는다. 프론트 화면을 통한 통합 및 main 병합 후 검수도 남아 있다.

D6 직접 삭제·30일 자동 삭제는 #20의 공개 함수가 아직 없어 미완료다. 서버는 `DELETE /api/scan-runs/:id`와 `deleteRun`/`sweepExpiredRuns` 연결 자리를 마련했지만 함수 부재 시 501 `RETENTION_STORE_NOT_READY`를 반환한다. 삭제했다고 응답하거나 조회만 숨겨 실제 삭제로 보고하지 않는다. 필요한 DB 함수와 묶음 삭제 시험은 [Issue 질문](https://github.com/sunhan2002-cyber/vibeguard/issues/15#issuecomment-8136018146)으로 민우에게 요청했다. 이 경계 때문에 전체 과제는 아직 완료가 아니다.
