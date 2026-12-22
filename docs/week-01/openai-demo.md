# OpenAI 코드 검사 시연

이 시연은 기존 A01 규칙 검사에 OpenAI 코드 검토 제안(AI01)을 더한다. AI 제안은 코드 조각에서 확인 가능한 문제 후보이며, 실제 취약점 판정이나 전체 코드의 안전 보증은 아니다. 입력한 코드는 로컬 백엔드를 통해 OpenAI API로 전송된다. 요청에는 `store: false`를 지정하고, API 키와 원본 코드는 저장소·응답·서버 로그에 남기지 않는다.

## 처음 실행하거나 서버를 다시 켤 때

Node 20 이상에서 저장소 폴더를 연다. **API 키를 코드·Git·브라우저 입력칸에 적지 않는다.** 백엔드 터미널에서 현재 실행에만 키를 넣는다.

```powershell
cd backend
$secret = Read-Host 'OpenAI API key' -AsSecureString
$env:OPENAI_API_KEY = ConvertFrom-SecureString $secret -AsPlainText
Remove-Variable secret
npm start
```

다른 터미널에서 프론트를 켠다. 최초 한 번 `npm ci`가 필요하다.

```powershell
cd frontend
npm ci
npm run dev
```

[http://127.0.0.1:5173/](http://127.0.0.1:5173/)에서 **OpenAI 검사 (A01 + AI 제안)**를 선택한다. 이 주소는 서버를 켠 **같은 컴퓨터에서만** 열린다. 새 브라우저 탭을 열어도 API 키는 입력할 필요가 없다. 서버 프로세스를 종료하면 위 백엔드 절차를 다시 실행한다.

## 시연 입력

```html
<div id="out"></div>
<script>
document.querySelector('#out').innerHTML = new URLSearchParams(location.search).get('message');
</script>
```

**검사하기**를 누르면 AI01 문제 제안, 위치, 설명과 수정 방향이 표시된다. `<img src="photo.png">`를 검사하면 A01 규칙의 대체 텍스트 누락이 표시된다. 모델은 `OPENAI_MODEL` 환경변수로 바꿀 수 있으며 기본값은 `gpt-6-luna`다.

OpenAI 호출은 사용량에 따라 과금될 수 있다. 오류가 나면 화면에 키 미설정, 키 거부, 사용 한도, 연결 실패 중 확인된 원인이 표시된다. AI 검사 입력은 UTF-8 기준 40KB 이하로 제한한다. 실제 사용자 코드나 비밀값이 든 코드는 시연에 사용하지 않는다.

DB 이력 저장, 자동 수정, 수정 전후 비교, URL 검사는 이 시연에 아직 연결되지 않았다.
