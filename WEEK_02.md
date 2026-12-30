# VibeGuard 2주차 과제 지시서

**12월 27일 통합 추가 과제** · [5명 작업 순서, 검증 기준, AI 지시문](docs/week-02/integration/README.md) · [D6·D9·D10 모두 A 확정](docs/decisions.md)

1주차 통합 코드와 [숙제 운영 규칙](HOMEWORK_PROCESS.md)을 기준으로 작성했다. 확정된 팀 구성은 선한 기획, 원광 백엔드, 태환 프론트엔드, 민우 DB, 기훈 QA·브라우저 검사다. 8주 개발 목표 안에서 이번 주는 **합성 단일 페이지 웹앱 하나의 실제 흐름**을 끝까지 연결한다.

## 읽을 문서

- [남은 기능과 성능 범위](docs/week-02/remaining-scope.md): 현재 구현과 미구현을 구분한 전체 목록
- [팀원별 작업 범위](docs/week-02/team-work-plan.md): 목적, 현재 상태, 작업, 인터페이스, 완료·제출 조건
- [2주차 검증 기준](docs/week-02/verification.md): F1~F3/E1 입력과 PM/FE/BE/DB/QA/I 판정 항목
- [팀원별 AI 지시문](docs/week-02/ai-prompts.md): 자기 AI에게 그대로 붙여넣는 독립 프롬프트
- [기존 제품 결정](docs/decisions.md): D1~D5 등 이미 확정된 정책

## 담당 과제

| 담당 | Issue ID | 담당 결과 |
|---|---|---|
| 선한 · 기획 | [W02-PM-01](https://github.com/sunhan2002-cyber/vibeguard/issues/13) | 핵심 흐름·결정·통합 검수 |
| 태환 · 프론트 | [W02-FE-01](https://github.com/sunhan2002-cyber/vibeguard/issues/14) | 기능이 보이는 화면, 마커·보완 목록·결과 버튼 |
| 원광 · 백엔드 | [W02-BE-01](https://github.com/sunhan2002-cyber/vibeguard/issues/15) | 실패 유형, 수정/재검사, ZIP/PDF/PR 경로 |
| 민우 · DB | [W02-DB-01](https://github.com/sunhan2002-cyber/vibeguard/issues/16) | 실행·화면 근거·전후 결과·산출물 상태 |
| 기훈 · QA·브라우저 | [W02-QA-01](https://github.com/sunhan2002-cyber/vibeguard/issues/17) | 격리 미리보기, 화면 근거·기능 유지·OCR 비교 |

## 공통 완료 기준

기능 버튼만 배치하거나 파일을 제출한 것으로 완료 처리하지 않는다. [검증 기준](docs/week-02/verification.md)의 자기 ID를 정상/실패 입력으로 실행하고 구현 / 테스트 / 실제 실행을 분리해 Issue와 PR에 근거를 남긴다. 사용자 보완 기능·화면 근거·수정본·산출물은 같은 검사 실행과 문제 ID로 연결해야 한다. 사용자 승인 없이 원본을 덮어쓰거나 GitHub PR을 생성하지 않는다. 원본 코드 영구 비저장, 근거 없는 점수 금지, 실패를 성공으로 표시하지 않는 정책을 유지한다.

팀장이 결정해야 할 질문은 **실제로 발생했을 때** 자기 과제 Issue에 선택지·추천안·차이·영향을 적고 선한에게 연결한다. 그동안 독립 작업은 계속한다. 각 제출은 완료/부분 완료/미완료/확인 불가로 검수하고, 다섯 과제의 개별 완료와 I-1~I-5 통합 완료를 별도로 판정한다.
