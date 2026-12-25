# W02-FE-01 화면 연결 계약

기준은 main `38ac4e0`과 [W02-FE-01 #14](https://github.com/sunhan2002-cyber/vibeguard/issues/14)다. 실제 API는 원광의 1주차 계약을 사용한다. 아래 2주차 데이터 형식은 프런트에서 검증한 제안이며 원광·민우·기훈의 회신과 실제 호출 대조가 필요하다.

| 담당 | 현재 연결과 확인할 계약 |
|---|---|
| 원광 | 현재 `POST /api/inspections`, `POST /api/ai/inspections`, `GET /api/ai/status`를 사용한다. 요청은 기존대로 `{code}`다. 기본 규칙은 A01, AI는 AI01과 코드 검사 요약을 표시한다. 2주차의 비교·적용·결과 생성 주소와 요청은 확정 대기다. |
| 민우 | 기존 `inspectionId`를 화면 실행 ID로 보존한다. 제안한 `workflow.scanRunId`는 이 값과 같아야 한다. 응답이 `pending/running/completed/partial/failed`를 구별하며, 기존 미적용 상태도 유지한다. API가 반환한 `findingId`를 그대로 써서 마커·코드 문제를 연결한다. |
| 기훈 | 이미지 URL과 실제 래스터 크기 `width,height`, `x,y`, `findingId`, `evidence: observed`를 함께 보내는 안이다. 좌상단 원점의 원본 이미지 픽셀 좌표를 CSS 비율로 변환한다. 스크롤·DPR·크롭을 반영한 좌표를 요청하며, API에서 서로 다른 크기의 이미지/좌표를 섞지 않아야 한다. |
| 선한 | D2 확장자 필터 없음, D3 VibeGuard 원본 영구 비저장·전송 안내, D4 점수 없음, D5 변경 검토 후 사용자 선택을 유지한다. 부분 실패에는 완료 산출물을 노출하지 않는다. |

## 제안하는 응답 추가 항목

- `workflow.scanRunId`는 같은 실행의 코드 결과와 연결한다. `preview`는 `ready/failed`, 동일 출처의 `/api/…` 이미지 URL, 원본 픽셀 크기, `markers[]`를 받는다. `inferred/unavailable`, ID 불일치, 잘못된 좌표, 이미지 크기 불일치는 마커를 생략한다. 쉬운 설명·사용자 영향(`userImpact`)·수정법·코드 줄은 같은 `findingId`의 발견 항목에서 읽는다.
- `features[]`는 안정적인 `featureId`, `type: button/screen/route`, `label`을 받는다. 사용자 추가·수정·제외는 현재 탭의 초안이다. 보완 확인을 눌러도 서버에는 전송되지 않는다. 재검사 요청 스키마가 확정되면 활성 목록과 제외 기록을 함께 전달하고, 서버가 적용한 기능 범위 버전을 응답해 이전 비교 결과와 섞이지 않도록 제안한다.
- `correction`은 `scanRunId`, `proposalId`, 가려진 `diff`다. 현재 적용 선택은 탭의 선택 상태다. 서버 재검사와 변경 적용은 주소·승인 계약이 정해진 뒤 연결한다. `verification`은 이전/이후 실행 ID와 같은 `featureId`의 `retained/removed/unknown/changed` 값을 받는다. 없는 값이나 보완 목록 변경 후의 과거 판정은 미확인으로 표시한다.
- `artifacts[]`는 각 `scanRunId`, `type: zip/pdf/pr`, `status: pending/running/ready/partial/failed/expired`, 오류 코드, 서버가 발급한 URL을 받는다. 확인 가능한 완료 응답에서 ZIP/PDF는 동일 출처 `/api/…`의 MIME과 비어 있지 않은 파일을 확인하고, PR은 서버 응답에서 실제 GitHub PR 주소 형식을 확인한 뒤 탐색 링크를 표시한다. 생성 요청, 만료 시간, 승인 증거의 필드, 재시도 계약은 확정 대기다.
- 현재 서버의 `OPENAI_RATE_LIMITED`는 일시 제한과 할당량 부족을 구별할 수 없다. 제안하는 `OPENAI_TEMPORARY_RATE_LIMIT`과 `OPENAI_QUOTA_EXCEEDED`는 따로 표시한다. 권한·연결·잘못된 응답·미리보기 실패·부분 실행도 구별한다. UI는 재시도가 가능한 연결·시간 초과·일시 제한만 재시도 동작으로 제안한다.

## Issue #14 계약 질문

**질문**
원광·민우·기훈과 실제 W02 응답에서 실행·발견 ID, 화면 좌표, 기능 목록 버전, 산출물 생성 상태를 어떻게 묶을까요? 특히 가려진 변경점의 승인 ID와 재검사에서 사용한 목록 버전이 필요합니다. [W02-PM-01 #13](https://github.com/sunhan2002-cyber/vibeguard/issues/13)

**근거**
현재 main의 검사 응답은 `inspectionId`와 `findingId`를 제공하지만 화면 근거·재검사·산출물 API가 없습니다. 팀 기준 I-1~I-4는 같은 실행의 근거, 사용자 보완을 반영한 재검사, 승인된 변경 산출물, 오류 분리를 요구합니다. [검증 기준](https://github.com/sunhan2002-cyber/vibeguard/blob/main/docs/week-02/verification.md)

**선택지와 추천안**
A안을 추천합니다. 기존 검사 응답에 선택적인 단계 데이터를 추가하고, 원본 이미지 픽셀 좌표와 실행 ID를 함께 전달합니다. 결과가 별도 경로로 오는 B안도 가능하며, 이 경우 실행/범위 버전과 폴링·만료 규칙이 필요합니다. 두 안 모두 수정 승인과 PR 생성에 서버 측 권한·사용자 확인이 필요합니다.

**영향 담당과 답변 전 작업**
원광은 API와 오류 코드, 민우는 ID와 작업 상태, 기훈은 F1/F2 크기·좌표와 보존 판정, 태환은 어댑터에 반영합니다. 선한에게 산출물 보관과 PR 승인 화면의 정책 판단을 요청합니다. 답을 기다리는 동안 1주차 실제 코드 검사와 2주차 화면의 스텁 검증을 계속 사용할 수 있습니다.
