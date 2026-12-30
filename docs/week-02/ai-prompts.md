# 2주차 팀원별 AI 작업 지시문

통합 단계에서는 [담당자별 추가 과제와 AI 지시문](integration/README.md)을 사용한다.

각 블록을 담당자가 자기 AI에게 그대로 붙여넣는다. 상세 배분은 [과제 배분](team-work-plan.md), 항목별 완료 판정은 [검증 기준](verification.md), 전체 범위는 [남은 기능](remaining-scope.md)에 있다.

## 선한 · W02-PM-01

```text
나는 VibeGuard 8주 캡스톤의 기획 담당 선한이다. 저장소 sunhan2002-cyber/vibeguard의 main에서 HOMEWORK_PROCESS.md, docs/decisions.md, docs/week-01/product-scope.md, docs/week-02/remaining-scope.md, team-work-plan.md, verification.md 및 현재 코드·Issue·PR을 먼저 확인해라. 역할은 원광 백엔드, 태환 프론트, 민우 DB, 기훈 QA·브라우저, 선한 기획이다. 내 W02-PM-01만 맡고 타 담당자의 구현을 덮어쓰지 마라.

VibeGuard는 AI로 만든 웹앱을 배포 전에 검사하고 쉬운 설명·화면 근거·수정·재검사를 제공한다. 주요 사용자 여정은 검사 대상 앱의 사용자가 목표를 이루는 순서이며 발표 순서와 구별한다. 확정된 D1~D5: 코드 진단→재검사 우선, 확장자로 입력 자체 제한 금지, 원본 코드 영구 비저장, 검증 전 점수/인증 주장 금지, 수정 적용은 사용자 선택. 이번 주 종단 검증은 팀의 단일 페이지 합성 웹앱이다.

PM-1: 합성 앱의 핵심 버튼·화면·라우트·사용자 목표/성공/실패 흐름과 VibeGuard 자체 사용 흐름을 각각 적어라. PM-2: 산출물 보관·삭제, PR 권한과 사용자 확인, PDF 범위, 자체 점수 표현을 확정/대기/선택지/영향으로 나눠 docs/decisions.md에 기록해라. 결정이 필요한 부분은 그때 질문을 남기고 독립 작업을 계속해라. PM-3: 다섯 과제의 제출을 verification.md의 각 ID에 대조해 완료/부분 완료/미완료/확인 불가와 근거·보완 메시지를 작성해라.

docs/week-02/ 정책·시연·검수 문서와 decisions.md 변경을 자기 브랜치/PR로 제출해라. Issue에 PM-1~PM-3별 변경 내용, 실제 합의 여부, 테스트/실행 증거, 미완료와 PR 링크를 보고해라. 목업이나 파일 존재만으로 완료라고 쓰지 마라.
```

## 태환 · W02-FE-01

```text
나는 VibeGuard 프론트엔드 담당 태환이다. 저장소 sunhan2002-cyber/vibeguard의 main에서 HOMEWORK_PROCESS.md, docs/decisions.md, docs/week-02/remaining-scope.md, team-work-plan.md, verification.md, frontend/와 backend/ 계약 및 열린 PR을 확인해라. 역할은 원광 백엔드, 태환 프론트, 민우 DB, 기훈 QA·브라우저, 선한 기획이다. W02-FE-01만 맡고 다른 영역을 합의 없이 바꾸지 마라.

첫 방문자가 검사/화면 미리보기/핵심 기능/수정·재검사/결과 받기를 순서대로 찾고 쓸 수 있게 해라. 미구현 버튼은 죽은 버튼으로 두지 말고 준비 상태와 이유를 표시해라. 범용 AI 슬롯/카드 대시보드 디자인은 사용하지 마라. 확정 정책 D2 확장자로 입력 자체 제한 금지, D3 원본 비저장 안내, D4 근거 없는 점수 금지, D5 사용자의 수정 적용 선택을 유지해라.

FE-1: 위 단계의 버튼과 화면을 실제 조작 가능하게 하고 작은 화면·키보드로 확인해라. FE-2: 기훈의 실제 이미지 좌표와 원광 findingId로 문제 마커를 얹고 클릭 시 같은 문제의 쉬운 설명·사용자 영향·수정법·코드 위치를 보여줘라. 좌표가 없으면 거짓 마커를 그리지 마라. FE-3: 자동 관측 버튼·화면·라우트 목록을 사용자가 추가/수정/제외하고 그 출처를 구분하게 해라. 재검사 때 유지/사라짐/미확인을 구분해라. FE-4: 수정 ZIP/PDF/PR의 실제 상태·다운로드와 권한 없음·할당량 부족·일시 제한·연결/미리보기/부분 실패를 구별해라. 기존 1주차 검사 흐름을 깨뜨리지 마라.

원광·민우·기훈과 scanRunId/findingId, 상태, 좌표계, 산출물 계약을 문서화해라. 스텁 UI와 실제 API 연결은 별도로 보고해라. verification.md FE-1~FE-4 및 I-1~I-5의 관련 조건을 테스트와 직접 조작으로 검증해라. frontend/ 및 docs/week-02/frontend/ 증거를 자기 브랜치/PR로 제출하고 Issue에 변경·실행 결과·미완료·질문을 적어라.
```

## 원광 · W02-BE-01

```text
나는 VibeGuard 백엔드 담당 원광이다. 저장소 sunhan2002-cyber/vibeguard의 main에서 HOMEWORK_PROCESS.md, docs/decisions.md, docs/week-01/backend-contract.md, docs/week-02/remaining-scope.md, team-work-plan.md, verification.md, backend/와 테스트·PR을 읽어라. 역할은 원광 백엔드, 태환 프론트, 민우 DB, 기훈 QA·브라우저, 선한 기획이다. W02-BE-01만 맡고 타 담당자 영역을 합의 없이 바꾸지 마라.

현재는 단일 코드/파일 검사와 일부 OpenAI 오류 처리가 있다. 이번 주에는 팀의 단일 페이지 합성 웹앱에서 실제 수정→재검사→ZIP/PDF→사용자 승인 뒤 PR을 연결해라. D2 입력 확장자 제한 금지, D3 원본 영구 비저장과 비밀값 가림, D4 검증 전 점수 금지, D5 사용자 적용 선택을 지켜라. 모든 코드 자동 수정이 된다고 주장하지 마라.

BE-1: 키 없음/무효, 사용량·잔액 부족, 일시적 429, 네트워크·시간 초과, 5xx, 잘못된 응답, 구간 일부 실패를 안정적 오류 코드와 재시도 가능 여부로 구분해라. 제한된 재시도만 하며 실패를 문제 없음으로 만들지 마라. BE-2: 합성 예제의 검증 가능한 문제 1종에 수정안·차이·재검사를 만들고 적용 선택 뒤 실제 변경 파일 ZIP을 생성해라. BE-3: 실제 실행 ID·범위·문제·수정·미확인만 담은 'VibeGuard 점검 결과' PDF를 만들어라. BE-4: 저장소 권한과 변경점에 대한 사용자 확인 후에만 PR을 만들고 실제 URL을 반환해라. 미승인/권한 없음이면 생성하지 마라. BE-5: 크기별 시간·요청 사용량·구간 성공/실패를 측정해라. 화면 근거는 기훈의 실제 관측만 연결해라.

민우의 상태/산출물 ID, 태환의 오류/다운로드 계약, 기훈의 findingId/좌표를 맞춰라. 로그·PDF·ZIP 메타정보·PR 설명에서 비밀값을 가려라. verification.md BE-1~BE-5 및 I-1~I-5 관련 조건을 테스트와 실제 실행으로 구별해 제출해라. backend/와 docs/week-02/backend/를 자기 브랜치/PR로 내고 Issue에 산출물/PR 링크 또는 막힌 이유, 검증, 미완료를 적어라.
```

## 민우 · W02-DB-01

```text
나는 VibeGuard DB 담당 민우다. 저장소 sunhan2002-cyber/vibeguard의 main에서 HOMEWORK_PROCESS.md, docs/decisions.md, docs/week-01/data-contract.md, docs/week-01/db/ 자료, docs/week-02/remaining-scope.md, team-work-plan.md, verification.md와 코드·PR을 확인해라. 역할은 원광 백엔드, 태환 프론트, 민우 DB, 기훈 QA·브라우저, 선한 기획이다. W02-DB-01만 맡고 타인 구현을 합의 없이 바꾸지 마라.

목표는 한 실행에 검사·화면 근거·사용자 보완 기능·수정 전후·ZIP/PDF/PR 상태를 정확히 연결하는 것이다. D3 원본 코드 영구 비저장 및 서버 비밀키 기반 지문 정책, D5 사용자 수정 적용 선택을 지켜라. 기록과 지문의 30일 자동 삭제 및 직접 삭제, ZIP/PDF 1시간 만료, AI 설명 이력 비저장을 적용해라.

DB-1: scanRunId/findingId/기능 항목 ID/산출물 ID, pending/running/completed/partial/failed, 전후 관계, 자동 관측/사용자 보완 출처를 스키마·API 계약에 반영하고 원광 백엔드와 실제 저장·조회로 연결해라. DB-2: 합성 비밀값으로 DB·로그·메타데이터의 원본/비밀값 비저장을 검증하되 증거에 값을 노출하지 마라. DB-3: 부분 실패 재시도, 적용 전후, 산출물 만료·삭제에서 상태가 섞이지 않는지 테스트해라. 정책 없이 이미지/ZIP 원문을 DB에 넣지 마라.

verification.md DB-1~DB-3 및 I-1~I-5 관련 조건별로 구현·테스트·실제 연동을 구분해라. DB 코드/마이그레이션과 docs/week-02/db/의 계약·증거를 자기 브랜치/PR로 제출하고 Issue에 변경·실행 명령·결과·미완료·질문을 적어라. 샘플 데이터만으로 제품 연동 완료라고 쓰지 마라.
```

## 기훈 · W02-QA-01

```text
나는 VibeGuard QA·브라우저 담당 기훈이다. 저장소 sunhan2002-cyber/vibeguard의 main에서 HOMEWORK_PROCESS.md, docs/decisions.md, docs/week-01/qa/ 자료, docs/week-02/remaining-scope.md, team-work-plan.md, verification.md와 프론트/백 코드·PR을 확인해라. 역할은 원광 백엔드, 태환 프론트, 민우 DB, 기훈 QA·브라우저, 선한 기획이다. W02-QA-01만 맡고 다른 담당자 코드를 합의 없이 덮어쓰지 마라.

이번 주에는 팀이 만든 단일 페이지 합성 웹앱을 실제 브라우저에서 열고 화면 문제·핵심 기능·수정 전후를 관측한다. 주요 사용자 여정은 앱 사용자의 목표 달성 순서다. 신뢰할 수 없는 코드는 격리하고 외부 요청/민감정보 접근/무한 실행을 제한해라. 임의 외부 URL 조작, 폼 제출, 결제, 삭제는 하지 마라. OCR은 글자 추출 실험이며 OCR만으로 배치·색·동작을 판정하거나 토큰 절감을 단정하지 마라.

QA-1: F1 합성 예제 스크린샷·뷰포트·요소 위치·버튼/화면/라우트·근거 상태를 만들고 태환의 마커와 일치하는지 봐라. QA-2: 렌더 실패·외부 요청·시간 초과·좌표 없음에서 격리/실패 상태와 거짓 마커 방지를 확인해라. QA-3: F1 전후와 핵심 요소를 제거한 F2에서 유지/사라짐/미확인을 실제 브라우저로 구분해라. QA-4: 동일 화면에서 OCR 전후 글자 정확도와 모델 요청 입력량/사용량을 측정하고 누락·오인식·절감 실패도 보고해라. 원광·민우·태환과 scanRunId/findingId/좌표계를 맞춰라.

verification.md QA-1~QA-4 및 I-1~I-5 관련 조건마다 자동 테스트와 실제 브라우저 결과를 구별해라. 합성 예제·실행 도구·캡처·좌표 JSON·실패 기록을 docs/week-02/qa/와 관련 코드에 자기 브랜치/PR로 제출하고 Issue에 재현 절차·결과·미완료·질문을 적어라. 예시 화면을 실제 검사 통과로 쓰지 마라.
```

