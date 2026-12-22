# OpenAI 질문 및 코드 검사 시연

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

[http://127.0.0.1:5173/](http://127.0.0.1:5173/)에서 시연한다. 이 주소는 서버를 켠 **같은 컴퓨터에서만** 열린다. 새 브라우저 탭을 열어도 API 키는 입력할 필요가 없다. 서버 프로세스를 종료하면 위 백엔드 절차를 다시 실행한다. 화면 오른쪽 위의 `API 키 설정됨`은 키 존재 여부만 뜻한다. 실제 연결 여부는 질문의 답변이나 AI 검사 결과로 확인한다.

## 질문 시연

화면 위쪽 **먼저 물어보세요**에 `내 말이 들리면 검사를 하지 말고 대답해`를 입력하고 **대답받기**를 누른다. `/api/assistant`가 이 문장을 OpenAI에 보내고, 답변을 해당 영역에 표시한다. 이 동작은 `/api/inspections`나 `/api/ai/inspections`를 호출하지 않는다. 텍스트 입력만 지원하며 마이크 음성은 듣지 않는다.

## 파일 선택 시연

아래 **코드를 확인하세요**에서 **파일 선택**을 누르고 [ai-demo-input.html](./ai-demo-input.html)을 고른다. 파일 내용이 코드 입력칸에 나타난 뒤 **코드 검사하기**를 누른다. 파일은 선택할 때 브라우저에서 UTF-8 텍스트로 읽고, 검사 버튼을 누를 때 입력된 코드가 서버로 전송된다. 300KB 이하의 텍스트 파일만 읽을 수 있으며 OpenAI 검사는 40KB 이하다. **예제 불러오기**로도 같은 종류의 합성 코드를 바로 입력할 수 있다.

## 시연 입력

```html
<div id="out"></div>
<script>
document.querySelector('#out').innerHTML = new URLSearchParams(location.search).get('message');
</script>
```

**코드 검사하기**를 누르면 AI01 문제 제안, 위치, 설명과 수정 방향이 표시된다. `<img src="photo.png">`를 검사하면 A01 규칙의 대체 텍스트 누락이 표시된다. 모델은 `OPENAI_MODEL` 환경변수로 바꿀 수 있으며 기본값은 `gpt-6-luna`다.

OpenAI 호출은 사용량에 따라 과금될 수 있다. 오류가 나면 화면에 키 미설정, 키 거부, 사용 한도, 연결 실패 중 확인된 원인이 표시된다. AI 검사 입력은 UTF-8 기준 40KB 이하로 제한한다. 실제 사용자 코드나 비밀값이 든 코드는 시연에 사용하지 않는다.

DB 이력 저장, 자동 수정, 수정 전후 비교, URL 검사는 이 시연에 아직 연결되지 않았다.
