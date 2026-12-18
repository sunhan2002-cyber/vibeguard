# W01-BE-01 검사 API 초안

## 범위와 선택 근거

저장소 `main`에는 서버와 API 계약이 없었다. 두 HTML은 설계·브라우저 목업이다. PR #6의 D1~D3를 기준으로 입력 코드 한 건을 메모리에서 검사하는 로컬 API를 만들었다. 이 환경에서 Node 24가 실행 가능했고 추가 패키지가 필요하지 않아 Node 표준 라이브러리를 택했다. 제품 서버 스택 확정으로 보지 않는다.

목업의 접근성 `A01`만 실제 실행한다. 코드 내용에서 `<img>` 태그가 있으면 검사하며 파일 이름이나 확장자는 받지 않는다. `alt`가 없으면 위치를 반환한다. JSX/템플릿 문법 전체를 이해하는 파서는 아니므로 실제 적용 범위는 일반적인 HTML 이미지 태그에 한정된다. 규칙이 적용되지 않았다는 결과는 문제 없음과 다르다. 점수, 통과 판정, 전체 안전성 보증은 제공하지 않는다.

## 실행

Node 20 이상. 저장소의 `backend` 폴더에서 `npm start`를 실행한다. 서버는 `127.0.0.1:8765`에만 바인딩된다. `VG_PORT`로 포트를 바꿀 수 있다. `npm test`는 자동 테스트, `node smoke.js`는 임시 로컬 서버에 실제 HTTP 요청 5건을 보낸다. 서버는 요청 본문을 기록하지 않으며 시작 메시지만 출력한다.

## 요청과 응답

`POST /api/inspections`, `Content-Type: application/json; charset=utf-8`

```json
{"code":"<main>\n<img src=\"x.png\">"}
```

200 응답 예시. UUID는 호출마다 바뀐다. 줄과 열은 1부터 시작한다.

```json
{
  "inspectionId":"<generated UUID>","status":"completed",
  "findings":[{"findingId":"<generated UUID>:1","ruleId":"A01","severity":"high","location":{"line":2,"column":1},"explanation":"이미지에 대체 텍스트(alt)가 없어 화면 읽기 사용자가 내용을 알기 어렵습니다.","recommendation":"이미지가 전하는 내용을 alt에 적고, 장식용이면 alt=\"\"를 적으세요.","evidence":"img 태그에 alt 속성이 없습니다.","snippet":null}],
  "appliedRules":["A01"],"skippedRules":[]
}
```

`<img src="x" alt="">`는 `findings: []`, `appliedRules: ["A01"]`이다. `const answer = 42;`는 `findings: []`, `appliedRules: []`, `skippedRules: [{"ruleId":"A01","reason":"이미지 태그를 찾지 못해 이 규칙을 적용하지 않았습니다."}]`이다. 후자는 전체 코드가 안전하다는 뜻이 아니다.

| HTTP | 오류 코드 | 상황 |
|---|---|---|
| 400 | `UNREADABLE_INPUT` | 깨진 UTF-8 또는 JSON |
| 413 | `INPUT_TOO_LARGE` | 요청 본문 300,000바이트 초과. 첫 주 로컬 보호 한도이며 제품 정책 미확정 |
| 415 | `UNREADABLE_INPUT` | JSON 이외 Content-Type |
| 422 | `INVALID_INPUT` | `code`가 문자열이 아님 |
| 422 | `EMPTY_INPUT` | 빈 문자열 또는 공백만 있음 |
| 500 | `INSPECTION_FAILED` | 검사 중 예외. 내부 오류와 입력 내용 미노출 |

오류 응답 형식은 `{"error":{"code":"EMPTY_INPUT","message":"검사할 코드가 비어 있습니다."}}`이다. 요청은 서버 메모리에만 두며 파일·DB에 저장하지 않는다. 응답 `snippet`은 현재 `null`이다. 안전한 가림 기준이 정해지기 전에는 원문 조각을 반환하지 않는다.

## 연결 계약 초안

- 태환: `code` 문자열 요청, `findings`/`appliedRules`/`skippedRules`와 위 오류 코드로 화면 상태 구분. 브라우저 연동과 CORS 설정은 이번 범위 밖이며 연동 전에 출처를 합의해야 한다.
- 민우: `inspectionId`는 실행 1회 ID, `findingId`는 해당 실행 안의 문제 ID, `ruleId`는 규칙 ID다. `status`는 현재 완료 응답에만 있다. 저장 대상 후보는 ID·상태·규칙·위치·심각도이며 원본과 `snippet`은 저장하지 않는다. DB 기록 자체는 구현하지 않았다.
- 기훈: `node smoke.js`로 문제 있음·문제 없음·미적용·빈 입력·읽을 수 없는 입력을 확인할 수 있다. 실패 응답은 `server.test.js`에서 검사 함수를 고장 내어 검증한다.
- 공통: 필드명과 심각도 값은 선한·태환·민우·기훈과 합의 전 초안이다. 관련 질문은 Issue #2에서 #1에 연결한다.

## 검증 기록

2026-12 로컬 Windows, Node 24.21.0. `npm test`: 4개 통과, 0개 실패. `node smoke.js`: 실제 HTTP 호출 결과는 다음과 같다. UUID만 가독성을 위해 치환했다.

```text
finding HTTP 200: A01, high, line 2, column 1, findings 1
clean HTTP 200: findings 0, appliedRules A01
skipped HTTP 200: findings 0, skippedRules A01 및 미적용 이유
empty HTTP 422: EMPTY_INPUT
unreadable HTTP 400: UNREADABLE_INPUT
```

| 조건 | 구현 | 자동 테스트 | 실제 HTTP |
|---|---|---|---|
| BE-1 위치·설명·심각도 | 완료 | 통과 | 확인 |
| BE-2 문제 없음 | 완료 | 통과 | 확인 |
| BE-3 빈 입력·잘못된 입력 | 완료 | 통과 | 확인 |
| BE-4 실행 명령·요청 응답 | 완료 | `npm test` | `node smoke.js` 확인 |
| BE-5 입력 로그 미노출 | 요청 로깅 없음, 응답 원문 조각 없음 | 합성 비밀값이 실패 응답에 없는지 통과 | 서버 시작 메시지만 출력, 실제 배포 로그 환경은 미검증 |

## 미완료 및 결정 대기

HMAC-SHA256 지문은 D3 추가 결정이지만 서버 비밀키 주입, 입력 정규화, 민우의 저장 필드 계약이 정해지지 않아 이번 최소 API에 넣지 않았다. 재검사 전후 요소 비교, 민감정보를 가린 조각 반환도 후속 계약 대상이다. 첫 규칙은 일반 HTML 태그만 다루며 여러 언어·프레임워크에서 같은 정확도를 보장하지 않는다. 원본 비저장 여부는 이 로컬 서버 코드에서만 확인했다.
