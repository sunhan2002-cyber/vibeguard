# 격리 미리보기

올라온 HTML 코드를 격리된 브라우저에서 열어 화면 이미지, 문제 위치, 버튼·입력칸·화면·라우트를 관측한다. 수정 전후를 비교해 기능이 그대로인지도 판정한다.

- 외부 패키지는 쓰지 않는다. 컴퓨터에 설치된 Edge나 Chrome을 쓰고, 다른 위치에 있으면 환경 변수 `BROWSER_PATH`로 알려 준다.
- 시험: `npm test --prefix preview`
- 제품 서버와 잇는 코드는 `backend/integration.js`에 있다. 제품에서 확인한 결과는 [QA 보고서](../docs/week-02/qa/README.md)에 있다.

## 서버에서 부르기

```js
import { compareFeatures, previewCode } from '../preview/preview.js';

const run = inspect(code);
const imageUrl = `/api/previews/${run.inspectionId}.png`;
const preview = await previewCode({ code, scanRunId: run.inspectionId, findings: run.findings, imageUrl });

const response = {
  ...run,
  findings: [...run.findings, ...preview.findings],
  appliedRules: [...run.appliedRules, ...preview.appliedRules],
  skippedRules: [...run.skippedRules, ...preview.skippedRules],
  workflow: preview.workflow,
};
// preview.image(PNG)는 imageUrl로 요청이 오면 따로 보낸다. 화면을 열지 못했으면 null이다.
```

수정 전후를 비교할 때는 두 코드를 각각 `previewCode`로 연 뒤 돌려받은 값을 고치지 않고 그대로 넘긴다. 기능마다 비교할 때만 쓰는 표시(`sameName`, `outside`, `unsure`, `passes`, `seenAt`)도 붙어 있다. `userFeatures`는 사용자가 직접 추가한 기능 목록이다.

```js
const { performed, reason, features } = compareFeatures(before, after, userFeatures);
```

`performed`가 `false`면 비교하지 못한 것이고 `features`는 비어 있다. 이전 코드가 없을 때도 그렇다. "사라진 기능 없음"이 아니라 모든 기능을 확인하지 못했다는 뜻이므로, 이상이 없는 것처럼 보여 주면 안 된다.

`previewCode`는 사용자 코드가 어떻게 생겼든 오류를 던지지 않는다. 화면을 열지 못하면 `status: 'failed'`와 이유를 돌려주므로, 이미 끝난 코드 검사 결과는 그대로 쓸 수 있다.

서버에서 지킬 것:

- **동시에 여는 미리보기 수를 제한한다.** 7개를 함께 열었을 때 정상 코드도 시간 제한에 걸렸고, 3개까지는 안정적이었다.
- **`status`가 `partial`이어도 이미지와 기능 목록을 버리지 않는다.** 바깥 글꼴이나 스크립트를 쓰는 앱은 화면이 열려도 늘 `partial`이다. 확인하지 못한 기능에는 이유가 붙어 있으므로 그대로 저장하고 비교하면 된다.
- 이미지, `features[].effect`, `observation`에는 사용자 화면의 글자가 들어 있다. DB나 로그에 남기지 않는 것을 제안한다.

## 돌려주는 값

| 필드 | 내용 |
|---|---|
| `status` | `completed` 끝까지 관측함 / `partial` 화면은 열었지만 일부를 확인하지 못함 / `failed` 화면을 열지 못함 |
| `reason` | 실패 이유 |
| `image` | 화면 이미지(PNG) |
| `workflow.preview` | 이미지 크기, 뷰포트, 마커 |
| `workflow.features` | 관측한 버튼(`button`), 화면(`screen`), 라우트(`route`), 입력칸(`input`). 확인한 것에는 결과(`effect`), 확인하지 못한 것에는 이유(`reason`)가 붙는다 |
| `findings` | 화면에서 찾은 문제. 지금은 `SCR01`(버튼의 가운데가 다른 요소에 가려져 눌리지 않음) 하나다 |
| `appliedRules`, `skippedRules` | `SCR01`을 적용했는지, 못 했다면 그 이유 |
| `unplaced` | 마커를 찍지 못한 문제와 이유 |
| `observation` | 막은 요청(종류별로 100개까지), 누른 순서, 걸린 시간, 다 확인한 뒤에야 나타난 버튼의 수(`appearedLater`), 화면 속 시계를 빨리 돌려 나중 모습까지 봤는지(`lookedAhead`), 화면을 열지 못했을 때 개발자가 볼 단서(`error`) |
| `observation.timings` | 화면을 연 순서대로, 연 이유(`first` 또는 기능 ID), 화면 열기(`loadMs`)와 클릭(`clickMs`) 시간, 가장 느린 단계(`slowestStep`, `slowestMs`), 멈춘 단계(`failedStep`) |
| `observation.browser` | 브라우저 버전과 시작 시간. 브라우저를 띄우지 않았으면 `null` |

**마커 좌표**는 이미지 왼쪽 위에서부터 센 픽셀이다. `evidence`가 `observed`면 규칙이 짚은 줄·칸의 요소를 화면에서 찾은 것이고, `inferred`면 줄 번호만 알아 추정한 것이다. AI 의견(`AI01`)은 칸 번호가 정확하지 않아 항상 `inferred`다.

**기능 ID**는 `button:#add-memo`, `button:screen:/:보내기`, `input:#memo-input`, `route:#/guide`, `route:https://example.com/cart`, `screen:#/guide` 형태다. 같은 기능이면 다시 열어도, 수정본에서도 같은 ID가 나온다.

**결과**(`features[].effect`)는 동작 때문에 화면에서 달라진 것이다. 수정 전후를 비교할 때 쓴다.

| 필드 | 내용 |
|---|---|
| `route`, `title` | 새로 열린 화면의 주소와 제목 |
| `figures` | 새로 열린 화면에서 숫자가 든 줄. 점수나 합계가 틀려졌는지 본다 |
| `added`, `removed`, `order` | 나타난 줄, 사라진 줄, 바뀐 차례 |
| `states` | 입력칸의 값, 체크, 펼침 같은 상태가 바뀐 것 |
| `dialogs` | 알림창 |
| `running` | 누른 뒤 저절로 가기 시작한 숫자(타이머) |
| `accepts`, `typing`, `enter` | 입력칸에만 있다. 글자가 들어갔는지, 글자를 넣었을 때와 Enter를 눌렀을 때의 반응 |

기능 ID와 이름은 DB에 저장되므로, 바깥 링크는 주소의 `?`와 `#` 앞까지만 쓰고 `mailto:`나 `data:` 링크는 버튼에 적힌 글자만 쓴다. 200자가 넘는 ID는 앞 150자와 지문으로 줄인다.

## 전후 판정

| 판정 | 뜻 |
|---|---|
| `retained` 유지 | 전후 모두 눌러서 같은 결과를 봤다. 입력칸은 글자를 넣었을 때와 Enter를 눌렀을 때의 반응까지 같다 |
| `changed` 변경 | 결과가 달라졌거나(`DIFFERENT_RESULT`), 전에는 안 되던 것이 되거나(`NOW_WORKS`), 이름이 바뀌었다(`RENAMED`) |
| `removed` 사라짐 | 화면에서 없어졌거나(`NOT_ON_SCREEN`), 전에는 동작했는데 눌러도 아무 결과가 나오지 않는다. 입력칸은 전에 보이던 반응이 모두 없어졌다 |
| `unknown` 미확인 | 한쪽이라도 실제로 확인하지 못했다. 이유가 `reason`에 있다 |

## 저절로 바뀌는 화면

배너, 타이머, 늦게 뜨는 목록은 아무것도 누르지 않아도 바뀐다. 이것을 버튼의 결과로 세지 않도록 이렇게 본다. 기다릴 때는 화면 속 시계를 빨리 돌리므로 실제로는 짧게 끝난다.

1. 화면이 처음 열리면 아무것도 누르지 않고 9초 동안 저절로 일어나는 일을 본다. 버튼으로 새 화면이 열렸을 때도 같다.
2. 버튼은 화면이 저절로 다 바뀐 뒤에 누른다. 그때 없어졌거나 안내 창에 가려진 것만 그 전에 누른다.
3. 누른 뒤 약 3초 동안 나타나는 결과를 본다. 답변이 한 글자씩 써지고 있으면 약 9초까지 더 본다.
4. 저절로도 일어나는 변화는 결과에서 뺀다. 누른 때와 겹쳐 가릴 수 없으면 `SELF_CHANGING`으로 남긴다.
5. 저절로 없어지거나 안내 창에 가려질 버튼은 다른 검사에서 때를 놓쳐 보지 못했어도 `사라짐`으로 판정하지 않는다.
6. 지금 시각은 `(시각)`으로 바꾸어 비교하고, 무작위 값(`Math.random`, `crypto`)은 늘 같은 순서로 준다. `Date.now()`로 만든 접수 번호와 걸린 시간(`0.02초`, `35ms`)은 달라도 같은 결과로 본다.

## 이유 코드

**화면을 열지 못함** (`status: failed`)

| 코드 | 뜻 |
|---|---|
| `EMPTY_INPUT` | 입력이 비었다 |
| `INPUT_TOO_LARGE` | 1,000,000바이트를 넘는다 |
| `NOT_HTML` | HTML이 아니라 바로 그릴 수 없다(일반 글, JSX 등). 확장자가 아니라 내용으로 판단한다 |
| `BLANK_SCREEN` | 열렸지만 한 가지 색뿐인 빈 화면이다 |
| `LOAD_TIMEOUT` | 5초 안에 열리지 않았다 |
| `NOT_RESPONDING` | 열린 화면이 3초 동안 응답하지 않았다 |
| `TIME_LIMIT` | 전체 12초를 넘었다 |
| `CRASHED` | 메모리를 너무 많이 쓰는 등으로 화면이 죽었다 |
| `NOT_OBSERVABLE` | 화면이 계속 새로 열리는 등으로 내용을 읽지 못했다 |
| `PREVIEW_ERROR` | 미리보기 자체의 결함이다. 사용자 코드 탓이 아니다. `observation.error`에 코드 위치가 남는다 |
| `BROWSER_NOT_FOUND`, `BROWSER_NOT_RESPONDING`, `BROWSER_EXITED` | 서버 쪽 브라우저 문제다. 사용자 코드 탓이 아니다. 브라우저가 시작하지 못하고 꺼졌으면 그때 남긴 글이 `observation.error`에 있다 |

**마커를 찍지 못함** (`unplaced`)

| 코드 | 뜻 |
|---|---|
| `NO_LOCATION`, `NO_TAG_AT_LOCATION` | 줄 번호가 없거나, 그 위치에 태그가 없다 |
| `AMBIGUOUS_LINE` | 줄 번호만 아는데 그 줄에 태그가 여러 개다 |
| `NOT_RENDERED`, `NOT_VISIBLE` | 화면에 만들어지지 않았거나, 보이지 않는다 |
| `OUTSIDE_IMAGE` | 이미지 범위 밖에 있다 |
| `MOVING` | 찍는 동안 움직여 위치를 정할 수 없다 |
| `PREVIEW_FAILED` | 화면을 열지 못했다 |

**기능을 확인하지 못함** (`features[].reason`, 판정의 `reason`)

| 코드 | 뜻 |
|---|---|
| `RISKY_ACTION`, `FORM_SUBMIT`, `EXTERNAL_LINK`, `NEW_WINDOW` | 삭제·결제·탈퇴 등, 폼 제출, 바깥 링크(`http://`처럼 읽을 수 없는 주소 포함), 새 창이라 누르지 않았다 |
| `DISABLED`, `NO_NAME` | 꺼진 버튼이거나, 구별할 이름이 없다 |
| `COVERED` | 가운데가 다른 요소에 가려져 있다. 겹쳐 있는 다른 버튼이 대신 눌릴 수 있어 누르거나 입력하지 않았다 |
| `NO_VISIBLE_CHANGE` | 누르거나 입력했지만 눈에 보이는 변화가 없었다 |
| `SELF_CHANGING` | 누른 때와 화면이 저절로 바뀌는 때가 겹쳐 이 버튼 때문에 바뀐 것인지 알 수 없거나, 저절로 없어지는 것이라 다른 검사에서 보지 못했다 |
| `INPUT_NOT_TRIED` | 비밀번호, 체크박스, 날짜, 파일처럼 글자를 넣어 보지 않는 입력칸이다 |
| `SCRIPT_ERROR` | 누르자 오류가 났다 |
| `OUTSIDE_NEEDED` | 바깥 주소나 다른 파일이 필요한데 격리 때문에 받지 못했다. 코드 탓인지 알 수 없다 |
| `FEWER_SAME_NAME` | 이름이 같은 버튼이나 입력칸이 줄었는데 어느 것인지 알 수 없다 |
| `NOT_FOUND_AGAIN` | 화면을 다시 열었을 때 같은 버튼을 찾지 못했다 |
| `CHECK_INCOMPLETE` | 수정본을 끝까지 보지 못했거나, 전후 한쪽만 나중 모습까지 봐서 달라졌다고 할 수 없다 |
| `NOT_OBSERVED` | 사용자가 추가한 기능을 화면에서 찾지 못했다 |
| `TIME_LIMIT`, `NOT_RESPONDING`, `LOAD_TIMEOUT`, `CRASHED`, `NOT_OBSERVABLE` | 위와 같다. 누르자 다른 스레드가 시작한 계산이 3초 안에 끝나지 않은 것도 `NOT_RESPONDING`이다 |

**비교하지 못함** (`performed: false`): `NO_PREVIOUS_CODE` 이전 코드가 없음, `BEFORE_PREVIEW_FAILED` 이전 화면을 열지 못함, `AFTER_PREVIEW_FAILED` 수정본 화면을 열지 못함

## 격리 방법

1. 실행할 때마다 임시 폴더로 브라우저를 새로 띄우고, 끝나면 화면 프로세스부터 바로 끝낸다. 폴더는 결과를 돌려준 뒤에 지운다. 다른 프로그램이 폴더를 붙잡고 있으면 1분쯤 다시 시도하고, 그래도 안 되면 남는다. 결과를 돌려주자마자 서버를 강제로 꺼도 남을 수 있다. 연 코드의 내용은 이 폴더에 남지 않는다. 오류 보고용 보조 프로세스(약 11MB)가 1분 안쪽으로 더 남을 때가 있지만 스스로 끝난다.
2. 코드는 메모리에서 바로 넘긴다. 그 밖의 요청은 모두 끊고 종류와 호스트만 기록한다.
3. 프로세스 전체의 통신도 끊는다. 2번만으로는 WebSocket과 WebRTC가 새어 나가는 것을 확인했다.
4. 새 창, 폼 제출, 내려받기를 브라우저가 거부하게 한다.
5. 브라우저 프로세스에는 실행에 필요한 환경 변수만 골라 넘긴다. 그대로 두면 서버의 `OPENAI_API_KEY`, `VG_GITHUB_TOKEN`, `VG_FINGERPRINT_KEY`를 물려받는다.
6. 화면 열기 5초, 동작 하나 3초, 전체 12초, 스크립트 메모리 512MB로 제한한다. 화면이 만든 긴 글, 요청 기록, 이미지 크기에도 상한이 있어 서버로 끝없이 넘어오지 않는다.
7. 화면 읽기나 원격 제어 같은 다른 프로그램이 브라우저 창을 조회해도 답하지 않게 한다. 답하면 Edge가 화면의 모든 요소에 접근성 정보를 만들어, 항목이 3만 개인 화면은 시간 제한에 걸렸다.

## 한계

- HTML 한 파일만 연다. React처럼 조립이 필요한 코드는 `NOT_HTML`이다.
- 바깥 라이브러리나 API를 쓰는 앱은 그 부분을 확인할 수 없다. 바깥 파일이 하나라도 빠지면 배치가 달라질 수 있어 `SCR01`도 적용하지 않는다.
- 폼을 제출하는 버튼은 누르지 않으므로 항상 미확인이다. 폼 안의 입력칸에는 글자만 넣고 Enter는 누르지 않는다.
- 버튼을 눌러 같은 화면에 나타난 버튼(모달 안의 버튼 등), `<div>`에 스크립트로만 붙인 클릭, iframe 안은 목록에 나오지 않는다.
- 버튼은 하나씩만 눌러 본다. 상품을 담은 뒤 장바구니를 열어야 보이는 고장처럼 두 번 이어 눌러야 드러나는 것은 찾지 못하고 `유지`로 나온다.
- 누른 뒤 약 3초보다 늦게 나오는 결과는 보지 못할 수 있다. 처음부터 가고 있던 타이머를 멈추는 버튼은, 버튼 글자가 바뀐 것까지만 보고 정말 멈췄는지는 보지 않는다.
- 저절로 나타나는 버튼은 약 5초 안에 나온 것까지 누른다. 그보다 늦거나 끝없이 늘어나는 버튼은 `partial`과 `appearedLater`로만 알리고, 확인이 모두 끝난 뒤에 나타나는 것은 알 수 없다. 0.5초 안에 사라지는 화면의 버튼은 미확인이 될 수 있다.
- 다른 스레드(Worker)에 맡긴 계산은 시계를 빨리 돌려도 빨라지지 않아, 끝날 때까지 실제로 3초까지 기다린다. 그보다 오래 걸리면 결과를 보지 못하고, 아무 변화도 없었으면 `NOT_RESPONDING`이다.
- 저절로 바뀌는 화면에서 시각을 보며 버티는 코드(`while (Date.now() < ...)`)는 멈춘 시계를 기다리다 `NOT_RESPONDING`이 된다.
- 한 번에 버튼을 20번까지만 누른다. 나머지는 `TIME_LIMIT`이다.
- 위험한 버튼은 이름과 id로만 가린다. `×`처럼 뜻을 알 수 없는 이름이면 삭제 버튼이어도 누른다. 격리된 화면이라 실제 자료는 바뀌지 않는다.
- 날짜를 보여 주는 결과는 전후를 다른 날에 검사하면 그대로여도 `changed`로 나올 수 있다.
- 이미지는 첫 화면만 찍고 너비 4,000px, 높이 8,000px까지다. 너비나 높이가 10만px를 넘으면 처음 보이는 부분만 찍는다.
- 브라우저 자체의 보안 허점까지 막지는 못한다. 실제 서비스에서는 권한이 낮은 별도 컴퓨터나 컨테이너에서 돌리는 것이 안전하다.
- 1MB에 가까운 코드는 느린 컴퓨터에서 시간 제한에 걸릴 수 있다. 이때는 실패나 미확인으로 알리고, 어디서 멈췄는지는 `observation.timings`에 남는다.
- Linux에서는 화면을 연 적이 없다. 태환의 클라우드에서는 Chromium이 샌드박스를 만들 수 없어 시작하지 않았다(`BROWSER_EXITED`). 샌드박스를 쓸 수 있는 컴퓨터가 필요하다. `--no-sandbox`를 붙이면 격리가 약해지므로 쓰지 않는다.
- Windows 11과 Edge 159에서만 확인했다. 브라우저 버전이 바뀌면 격리와 접근성 옵션이 그대로 듣는지 `npm test --prefix preview`로 확인해야 한다.
