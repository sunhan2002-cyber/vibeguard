# W02-FE-01 검증 기록

기준 `main`은 `38ac4e0`이다. 이 변경은 다섯 단계의 프런트엔드 화면과 계약 어댑터를 추가했다. 실제 백엔드와 연결하는 1주차 기본 규칙 검사는 유지했다. 키가 없는 로컬 서버에서 AI 오류도 재현했다. 아래 W02 스텁은 Playwright 네트워크 가로채기에서만 사용하며 빌드에는 포함하지 않는다.

## 재현

저장소 루트에서 설치·검증한다. 브라우저 스크립트는 Chromium과 `playwright-core`가 필요하다. 팀 QA 자동 검사 도구는 변경하지 않았다.

```sh
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix backend test
python docs/week-01/db/backend_store_check.py --backend-dir backend --fixtures-dir docs/week-01/qa/fixtures/code
```

두 터미널에서 `npm --prefix backend start`와 `npm --prefix frontend run preview -- --port 4173`을 실행한다. 다른 터미널에서 아래 명령을 실행한다. Chromium 설치 경로에 맞춰 `CHROMIUM`을 바꿀 수 있다.

```sh
PLAYWRIGHT_MODULE=/절대경로/playwright-core/index.mjs CHROMIUM=/usr/bin/chromium \
  node docs/week-02/frontend/browser-check.mjs
```

## 완료 조건별 결과

| 항목 | 구현·실행한 범위 | 미완료 | 증거 |
|---|---|---|---|
| FE-1 | 실제 앱에서 다섯 단계를 찾고 화면을 전환했다. Tab/Enter로 390px 화면의 결과 버튼과 안내를 확인했다. | 없음 | [390px 키보드](evidence/02-mobile-keyboard.png) |
| FE-2 / I-1 | 테스트 응답의 실제 Chromium 합성 이미지와 픽셀 좌표로 A01 마커를 표시했다. 클릭 후 같은 ID의 설명·영향·수정법·줄 번호가 표시되고 코드 문제 항목으로 포커스가 이동했다. 타 실행 ID·추론 좌표는 표시하지 않았다. 실제 W01 검사에서 좌표가 없을 때 마커가 0개임을 확인했다. | 기훈의 F1 이미지·원광의 문제 ID를 연결한 실제 제품 실행 | [스텁 화면 마커](evidence/03-stub-marker.png) |
| FE-3 / I-2 | 스텁 목록에서 버튼·화면·라우트를 표시했다. 추가·수정·제외하고 자동/사용자 출처를 확인했다. 유지·사라짐·미확인 판정을 확인했고 보완 뒤 과거 판정은 미확인으로 표시했다. 수정안 확인과 선택·취소 뒤에도 입력 원본은 같았다. | 보완 목록의 서버 저장, F1/F2 재검사·비교 및 수정 적용 요청 | [스텁 목록 보완](evidence/04-stub-features.png) |
| FE-4 / I-3 | 스텁 PDF 파일의 브라우저 다운로드, ZIP 만료·형식 불일치, PR 권한 거부를 확인했다. 부분 실행에는 다운로드를 제공하지 않았다. | 실제 변경 ZIP·실행별 PDF 생성과 승인 후 PR 생성 | [스텁 결과 받기](evidence/05-stub-delivery.png) |
| I-4 | 실제 서버의 키 없음 응답을 확인했다. 할당량·일시 제한·연결·잘못된 응답·미리보기·부분 실패는 스텁에서 재현했다. 기존 429 코드가 여러 의미를 가진다는 안내를 제공한다. | 운영 API의 할당량/일시 제한 구분과 W02 부분 실패의 실서버 응답 | [브라우저 로그](evidence/browser-result.txt) |
| I-5 | 프로덕션 빌드 성공, FE 테스트 12건, BE 테스트 13건, 민우의 W01 DB 대조 실패 0건. Chromium에서 확장자 없는 파일→실제 A01 발견, 수정한 입력→문제 없음, 일반 텍스트→미적용, 빈 입력 미전송을 확인했다. | 실제 OpenAI 키가 있는 정상 실행, DB 제품 저장·조회와 2주차 브라우저 통합 | [실제 A01 화면](evidence/01-live-a01.png) · [브라우저 로그](evidence/browser-result.txt) |

검사 대상은 합성 자료다. 증거의 스텁 표시는 테스트 스크립트가 캡처를 위해 덧붙였다. 제품에서 임의 코드를 렌더링하거나 외부 사이트를 조작하지 않는다. 팀에 확인할 ID·좌표·상태·산출물과 Issue 질문은 [화면 연결 계약](contract.md)에 있다.
