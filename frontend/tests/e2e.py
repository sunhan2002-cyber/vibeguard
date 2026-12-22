"""브라우저 조작 검증 (FE-1~FE-6). 실행: python3 tests/e2e.py  (vite preview 4173, stub 8765 필요)"""
import json, sys, pathlib
from playwright.sync_api import sync_playwright
OUT = pathlib.Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
APP = 'http://127.0.0.1:4173/'; API = 'http://127.0.0.1:8765'
log = []
def rec(id_, ok, note): log.append({'id': id_, 'pass': bool(ok), 'note': note}); print(('PASS' if ok else 'FAIL'), id_, note)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 900, 'height': 1000})
    errors, reqs = [], []
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('request', lambda r: reqs.append(r.url))
    pg.goto(APP)
    shot = lambda n: pg.screenshot(path=str(OUT / f'W01-FE-01-{n}.png'), full_page=True)
    SECRET = 'CANARY_9f3a7_do_not_leak'

    # ---- 모드별 입력칸 표시
    pg.check('input[name=mode][value=sample]')
    rec('예시 모드: API 주소칸 숨김', pg.is_hidden('#api-url') and pg.is_visible('#scenario'), '')
    # ---- 예시 응답 모드: 4상태 (FE-1, FE-2, FE-3)
    pg.fill('#code', f'<img src=x>\nconst k="{SECRET}";')
    for key, h2, sname in [('found', '문제 2개 발견', 'sample-found'), ('clean', '문제 없음', 'sample-clean'), ('not_applicable', '검사하지 못했어요 (적용된 규칙 0개)', 'sample-not-applicable'), ('error', '검사하지 못했어요', 'sample-error')]:
        pg.select_option('#scenario', key); pg.click('#submit')
        pg.wait_for_selector('#result h2:not(:has-text("검사 중"))')
        t = pg.inner_text('#result h2'); body = pg.inner_text('#result')
        rec(f'sample-{key}', t == h2 and '예시 응답입니다' in body or key == 'error', f'h2={t!r}')
        shot(sname)
        if key == 'found':
            rec('FE-3 문제ID·위치·설명', all(s in body for s in ['sample-finding-1', '15번째 줄', 'SEC01', '[예시 문구]']), 'ID/위치/설명 표시')
        if key == 'clean':
            rec('clean은 범위 표시·점수 없음', '실행한 규칙 2개' in body and not __import__('re').search(r'\d\s*점|점수:', body), '검사 범위 있음, 점수 문구 없음')
        if key == 'not_applicable':
            rec('미적용은 문제 없음과 구별', '문제 없음' not in t and '문제가 없다는 뜻이 아니에요' in body, t)
        if key == 'error':
            rec('오류는 문제 없음/통과 아님', '문제 없음' not in body and 'engine_timeout' in body, '오류 코드 표시')
    rec('예시 모드에서 코드 미전송', not any('/api/inspections' in u or '/api/ai/inspections' in u or SECRET in u for u in reqs), f'요청 {len(reqs)}건 중 검사 요청 없음')

    # ---- 새 질문 경로와 로컬 파일 선택
    pg.route('**/api/assistant', lambda route: route.fulfill(status=200, json={'answer': '입력한 문장을 읽었습니다.', 'model': 'test-model'}))
    previous_result = pg.inner_text('#result')
    pg.fill('#message', '내 말이 들리면 검사하지 말고 대답해')
    pg.click('#chat-submit')
    pg.wait_for_selector('#chat-result:has-text("입력한 문장을 읽었습니다.")')
    rec('질문은 답변 영역에 표시하고 검사 결과는 유지', pg.inner_text('#result') == previous_result, '')
    pg.unroute('**/api/assistant')
    sample_file = pathlib.Path(__file__).parents[2] / 'docs/week-01/ai-demo-input.html'
    pg.set_input_files('#code-file', str(sample_file))
    pg.wait_for_function('document.querySelector("#code").value.includes("innerHTML")')
    rec('파일 선택 후 코드 입력', 'ai-demo-input.html' in pg.inner_text('#file-state') and '<img' in pg.input_value('#code'), '')

    # ---- FE-4 빈 입력/공백: 요청 전송 없음 (실제 API 모드)
    pg.check('input[name=mode][value=api]'); pg.evaluate('(url) => { document.getElementById("api-url").value = url }', API)
    n0 = len(reqs)
    for val in ['', '   \n\t  ']:
        pg.fill('#code', val); pg.click('#submit')
        rec('FE-4 빈/공백 안내', pg.is_visible('#code-hint') and 'inspections' not in ' '.join(reqs[n0:]) and pg.evaluate('document.activeElement.id') == 'code', f'val={val!r}')
    shot('api-empty-input')

    # ---- 실제 API 경로(스텁) 상태들
    def run(marker, expect_h2, name):
        pg.fill('#code', f'line1\n{marker} {SECRET}'); pg.click('#submit')
        pg.wait_for_selector('#result h2:not(:has-text("검사 중"))')
        t = pg.inner_text('#result h2'); shot(name); return t, pg.inner_text('#result')
    t, body = run('STUB:found', '', 'api-found'); rec('api found', t == '문제 1개 발견' and 'stub-f-1' in body and '2번째 줄' in body and '예시 응답입니다' not in body, t)
    t, body = run('STUB:clean', '', 'api-clean'); rec('api clean', t == '문제 없음' and '예시 응답입니다' not in body, t)
    t, body = run('STUB:na', '', 'api-not-applicable'); rec('api 규칙 미적용', t.startswith('검사하지 못했어요 (적용된') and '문제 없음' not in t, t)
    t, body = run('STUB:fail500', '', 'api-error-500'); rec('api HTTP 500', t == '서버가 요청을 받아들이지 않았어요' and 'engine_timeout' in body and '문제 없음' not in t, t)
    t, body = run('STUB:badshape', '', 'api-error-contract'); rec('api 계약 불일치→오류', t == '서버 응답을 이해하지 못했어요' and '문제 없음' not in t, t)
    pg.evaluate('document.getElementById("api-url").value = "http://127.0.0.1:8799"'); pg.fill('#code', 'x'); pg.click('#submit')
    pg.wait_for_selector('#result h2:not(:has-text("검사 중"))'); t = pg.inner_text('#result h2'); shot('api-error-network')
    rec('api 연결 실패', t == '서버에 연결하지 못했어요', t)
    pg.evaluate('document.getElementById("api-url").value = ""'); pg.click('#submit'); pg.wait_for_selector('#result h2:not(:has-text("검사 중"))')
    rec('api 주소 없음 안내', pg.inner_text('#result h2') == '검사 API 주소가 없어요', '')
    rec('서버 전송 모드에 "브라우저 밖으로 보내지 않" 문구 없음', '브라우저 밖으로' not in pg.content() and '보내지 않' not in pg.inner_text('#mode-note'), '')
    rec('코드가 저장소·쿠키에 남지 않음', pg.evaluate('localStorage.length+sessionStorage.length') == 0 and SECRET not in json.dumps(pg.context.cookies()), 'storage 0건')

    # ---- FE-5 키보드만 (새 페이지, 마우스 없음)
    kp = b.new_page(viewport={'width': 900, 'height': 1000}); kp.goto(APP)
    kp.check('input[name=mode][value=sample]')
    kp.focus('#code')
    order = ['code']
    kp.keyboard.type('<img src=x>')            # 입력
    kp.keyboard.press('Tab'); focus_btn = kp.evaluate('document.activeElement.id')
    kp.keyboard.press('Enter')                  # 실행
    kp.wait_for_selector('#result h2:has-text("문제 2개 발견")')
    rec('FE-5 키보드 입력·실행·결과', focus_btn == 'submit' and kp.evaluate('document.activeElement.tagName') == 'H2', f'Tab순서={order}→submit, 결과 제목으로 포커스 이동')
    kp.screenshot(path=str(OUT / 'W01-FE-01-keyboard-only-result.png'), full_page=True)
    # 라디오·셀렉트도 키보드: 화살표
    kp.focus('input[name=mode][value=sample]'); kp.keyboard.press('ArrowUp')
    rec('FE-5 라디오 키보드 전환', kp.is_hidden('#api-url') and kp.is_hidden('#scenario'), 'ArrowUp → 기본 규칙 모드, 예시 선택 숨김')

    # ---- 진행 중 상태는 stub가 즉시 응답이라 sample 지연(600ms)에서 확인
    pg.check('input[name=mode][value=sample]'); pg.fill('#code', 'x'); pg.click('#submit')
    pg.wait_for_selector('#result h2:has-text("검사 중")'); dis = pg.is_disabled('#submit'); shot('sample-running')
    pg.wait_for_selector('#result h2:not(:has-text("검사 중"))')
    rec('FE-2 진행 중 상태·중복 방지(버튼 비활성)', dis, '검사 중 버튼 disabled')
    unexpected = [e for e in errors if 'Failed to load resource' not in e]  # 스텁의 의도된 500, 닫힌 포트 연결 실패는 제외
    pg.check('input[name=mode][value=api]'); pg.evaluate('(url) => { document.getElementById("api-url").value = url }', API)
    t, body = run('STUB:na', '', 'api-not-applicable'); rec('결과에 null/undefined 글자 없음', 'null' not in body and 'undefined' not in body, '')
    rec('콘솔 오류(의도하지 않은 것) 없음', not unexpected, f'전체 {len(errors)}건 중 의도된 리소스 오류 제외 {len(unexpected)}건')
    b.close()
json.dump(log, open(OUT / 'e2e-result.json', 'w'), ensure_ascii=False, indent=1)
print('FAILED' if any(not x['pass'] for x in log) else 'ALL PASS', len(log))
