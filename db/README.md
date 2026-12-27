# 검사 기록 저장소

검사 실행, 화면 위치, 핵심 기능 목록, 수정 전후, ZIP/PDF/PR 상태를 저장하고 조회한다. 필드와 상태의 뜻은 [데이터 계약](../docs/week-02/db/data-contract.md)에 있다.

- Node 22.13 이상. 외부 패키지는 쓰지 않고 Node에 들어 있는 `node:sqlite`를 쓴다. 실행하면 실험 기능이라는 경고가 한 줄 나온다.
- 시험: `npm test --prefix db`
- **제품 서버(`npm start`)에는 아직 연결하지 않았다.** 아래 방식으로 이으면 실제 서버에서 저장·조회되는 것은 확인했다([결과](../docs/week-02/db/evidence/integration-check.txt)).

## 서버에 붙이기

`backend/server.js`의 마지막 부분에서 검사 함수를 감싸 넘기면 된다. `inspect`와 `inspectWithAi`는 그대로 쓴다.

```js
import { attachStore } from '../db/attach.js';
import { openStore } from '../db/store.js';

const store = openStore({ path: process.env.VG_DB_PATH });
store.recoverInterrupted(); // 지난번에 꺼지면서 멈춘 작업을 실패로 정리한다. 서버를 한 개만 띄울 때만 쓴다.
const onStoreError = (code) => console.error(`STORE ${code}`); // 코드만 기록한다

makeServer(
  attachStore(store, { inspect, preview: previewCode, onStoreError }), // preview는 PR #19가 병합된 뒤
  attachStore(store, { inspect: inspectWithAi, onStoreError }),
).listen(PORT, HOST);
```

| 환경 변수 | 내용 |
|---|---|
| `VG_DB_PATH` | DB 파일 위치. 저장소 폴더 밖을 권한다 |
| `VG_FINGERPRINT_KEY` | 지문 비밀키, 32바이트 이상. 없거나 짧으면 열리지 않는다. 저장소·로그에 남기지 않는다 |
| `VG_FINGERPRINT_KEY_ID` | 키 이름, 예: `k1`. 키를 바꾸면 이름도 바꾼다 |

저장에 실패해도 검사 결과는 사용자에게 돌아가고, 응답의 `stored`가 `false`가 된다.

## 함수

| 함수 | 하는 일 |
|---|---|
| `startRun`, `markRunning`, `finishRun` | 실행 시작 → 진행 → 완료·부분 실패·실패. `attachStore`가 대신 부른다 |
| `getRun(id, { imageUrl })` | 한 실행의 모든 기록. 미리보기 이미지가 서버 메모리에 있을 때만 `imageUrl`을 넘긴다 |
| `saveFeatures(id, { baseVersion, features })` | 사용자가 보완한 기능 목록을 새 버전으로 저장 |
| `saveCorrection`, `decideCorrection`, `linkRecheck` | 수정안 등록 → 적용·거절 → 재검사 연결 |
| `saveVerification(id, { listVersion, performed, reason, features, findings })` | 재검사의 기능 비교와 문제 비교 저장 |
| `createArtifact`, `startArtifact`, `finishArtifact`, `failArtifact` | ZIP/PDF/PR 생성 상태 |
| `openArtifact(id)` | 내려받기 직전 확인. 만료됐으면 `ARTIFACT_EXPIRED` |
| `sweepArtifacts(removeFile)`, `discardArtifact(id)` | 만료·실패한 파일 정리, 기한 전 삭제 |

거부할 때는 `StoreError`를 던지고 이유는 `error.code`에 있다. 한 함수의 기록은 모두 남거나 하나도 남지 않는다.
