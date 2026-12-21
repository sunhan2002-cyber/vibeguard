# W01-QA-01 합성 테스트 자료와 도구

QA 기준과 실행 기록은 [`../qa-matrix.md`](../qa-matrix.md)에 있다. 이 폴더는 그 근거가 되는 합성 자료와 실행 도구다. 프로젝트 구조가 합의되면 위치를 옮길 수 있다.

| 경로 | 내용 |
|---|---|
| `fixtures/code/` | 코드 검사용 합성 예제 C01~C11. 비밀값은 모두 가짜다 |
| `url-target/server.mjs` | URL 검사 실험용 합성 대상 서버 (127.0.0.1 전용) |
| `tools/mockup-oracle.mjs` | 목업 HTML의 규칙 엔진으로 합성 예제를 검사한다 (목업 관측값이지 제품 결과가 아님) |
| `tools/url-probe.mjs` | HTTP 수준 관측: 상태 코드, 시간 초과, 연결 실패 |
| `tools/browser-check.mjs` | 실제 브라우저(Edge/Chrome headless)로 클릭·오류·스크린샷 관측 |
| `evidence/` | 2026-12-17 실행 결과 |

## 실행 방법

필요한 것: Node 22 이상, Edge 또는 Chrome. npm 설치는 필요 없다. 저장소 최상위 폴더에서 실행한다.

```powershell
node docs/week-01/qa/tools/mockup-oracle.mjs
```

URL 실험은 터미널 두 개를 쓴다. 첫 번째 터미널에서 합성 대상을 띄운다 (종료: Ctrl+C).

```powershell
node docs/week-01/qa/url-target/server.mjs 5300
```

두 번째 터미널에서 관측 도구를 실행한다. 5399 포트는 비어 있어야 한다 (연결 실패 시나리오용).

```powershell
node docs/week-01/qa/tools/url-probe.mjs
```

```powershell
node docs/week-01/qa/tools/browser-check.mjs --out docs/week-01/qa/evidence
```

Edge·Chrome이 기본 위치에 없으면 `$env:BROWSER_PATH = "<브라우저 실행 파일 경로>"`를 먼저 설정한다. `--json <파일>`(oracle, probe)이나 `--out <폴더>`(browser-check)를 주면 결과를 파일로 남긴다. 모든 시나리오가 기대와 같으면 종료 코드 0이다.

## 지켜야 할 것

- 도구는 127.0.0.1·localhost 대상만 실행한다. URL 검사 대상은 QA Q4 A(D7, 2026-12-18 확정)로 팀 합성 대상과 소유권을 확인한 URL로 정해졌고, 같은 출처의 안전한 링크·버튼만 조작하며 폼 제출·결제·삭제는 제외한다. 소유 확인 방법·안전 동작 판별 기준·시간 한도는 결정 대기이고 이 도구에는 소유 확인 기능이 없다. 그래서 외부 URL에는 쓰지 않는다.
- U4가 누르는 "바로 결제하기"는 합성 대상 안의 가짜 버튼이다. 요청 없이 화면 스크립트 오류만 낸다. 제품 URL 검사에서는 결제 동작을 누르지 않는 것이 기대 결과다(`qa-matrix.md` §5.1, U11).
- 실제 비밀키·고객 코드·개인정보를 예제나 증거에 넣지 않는다.
- 실행하지 않은 시나리오는 통과로 기록하지 않는다.
