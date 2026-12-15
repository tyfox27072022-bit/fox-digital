# Starts a throwaway local copy and checks the public pages, enquiry, approval and dashboard in Chromium.
# Needs: pip install playwright && python -m playwright install chromium
import os, re, subprocess, tempfile, time, shutil, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = '8799'
B = f'http://localhost:{PORT}'
copy = pathlib.Path(tempfile.mkdtemp()) / 'fox'  # never touches your own .local data
shutil.copytree(ROOT, copy, ignore=shutil.ignore_patterns('.git', '.local', 'node_modules', 'dist'))
log = open(copy / 'server.log', 'w+')
server = subprocess.Popen(['node', 'scripts/local.mjs'], cwd=copy, env={**os.environ, 'PORT': PORT}, stdout=log, stderr=log)
problems = []
try:
    for _ in range(60):
        time.sleep(0.5)
        log.seek(0)
        match = re.search(r'Setup token \(first run only\): (\w+)', log.read())
        if match:
            break
    token = match.group(1)
    with sync_playwright() as p:
        browser = p.chromium.launch()

        def new_page(**kw):
            page = browser.new_page(**kw)
            page.on('pageerror', lambda e: problems.append(f'script error: {e}'))
            page.on('dialog', lambda d: d.accept())
            return page

        for width in (375, 768, 1366):
            page = new_page(viewport={'width': width, 'height': 900})
            for name in ['index', 'pricing', 'about', 'faq', 'privacy', 'terms', 'checkout', 'hosting', 'status', '404']:
                page.goto(f'{B}/{name}.html')
                page.wait_for_timeout(200)
                r = page.evaluate("""() => ({ over: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('h1').length,
                  unlabelled: [...document.querySelectorAll('input,select,textarea')].filter(e => e.type !== 'hidden' && !e.labels.length && !e.ariaLabel).length,
                  links: [...new Set([...document.querySelectorAll('a[href]')].map(a => a.href.split('#')[0]).filter(h => h.startsWith(location.origin)))] })""")
                bad = [link for link in r.pop('links') if page.request.get(link).status >= 400]
                if r['over'] > 1 or r['h1'] != 1 or r['unlabelled'] or bad:
                    problems.append(f'{name} at {width}px: {r} broken={bad}')
            page.close()

        page = new_page(viewport={'width': 375, 'height': 900})
        page.goto(B + '/index.html')
        page.fill('[name=businessName]', 'Browser Bakery')
        page.fill('[name=email]', 'b@example.com')
        page.fill('[name=goals]', 'Show our bread and opening times to local people')
        page.click('#intake summary')
        page.fill('[name=pages]', 'Menu, About')
        page.check('[name=privacyAccepted]')
        page.click('#intake button[type=submit]')
        page.wait_for_selector('#result a')
        page.click('#result a')
        link = page.url

        api = browser.new_context().request
        setup = api.post(B + '/api/auth/setup', data={'setupToken': token, 'email': 'o@example.com', 'password': 'correct horse battery'})
        cookie = setup.headers['set-cookie'].split(';')[0]

        def owner(path, data=None):
            r = api.fetch(B + path, method='GET' if data is None else 'POST', data=data, headers={'cookie': cookie})
            assert r.ok, (path, r.text())
            return r.json()

        for step in owner('/api/cycle/steps')['steps']:
            owner('/api/cycle/' + step, {})
        owner(f"/api/quotes/{owner('/api/list/quotes')['rows'][0]['id']}/accept", {})
        approval = next(a for a in owner('/api/list/approvals')['rows'] if a['type'] == 'accept_customer')
        owner('/api/approvals/' + approval['id'], {'approve': True})
        project = owner('/api/list/projects')['rows'][0]
        if project['status'] == 'draft':
            owner(f"/api/projects/{project['id']}/build", {})
        if owner('/api/list/projects')['rows'][0]['status'] != 'ready':
            owner(f"/api/projects/{project['id']}/qa", {})

        page.goto(link)
        page.reload()
        page.wait_for_selector('iframe')
        page.get_by_role('button', name='about').click()
        page.wait_for_timeout(300)
        assert page.frame_locator('iframe').locator('h1').inner_text() == 'About'
        page.get_by_role('button', name='Approve this version').click()
        page.wait_for_selector('text=You approved this version')
        page.fill('[aria-label="Your message to Fox Digital"]', 'When will it be ready?')
        page.get_by_role('button', name='Send message').click()
        page.wait_for_selector('text=Sent. We will reply by email.')

        app = new_page()
        app.goto(B + '/app/')
        app.fill('input[type=email]', 'o@example.com')
        app.fill('input[type=password]', 'correct horse battery')
        app.keyboard.press('Enter')
        app.wait_for_timeout(1000)
        app.goto(f"{B}/app/#project/{project['id']}")
        app.wait_for_selector('text=customer approved')
        app.goto(B + '/app/#support')
        app.wait_for_selector('text=When will it be ready?')
        app.goto(B + '/app/#agents')
        app.get_by_text('Enabled scheduled specialists').wait_for()
        app.get_by_text('Enabled project-type gates').wait_for()
        app.get_by_role('cell', name='Project-type gate').first.wait_for()

        # Expense approval is a bookkeeping review only; it must not create a payment.
        app.goto(B + '/app/#finance')
        app.get_by_label('Description').fill('Browser-test expense')
        app.get_by_label('Amount in £').fill('12.34')
        app.get_by_role('button', name='Record expense').click()
        app.wait_for_selector('text=Browser-test expense')
        app.goto(B + '/app/#approvals')
        expense_card = app.locator('.card').filter(has_text='Review expense £12.34: Browser-test expense')
        expense_card.wait_for()
        expense_card.get_by_role('button', name='View details').click()
        expense_card.get_by_text('Approving this item records the expense in the ledger only. No payment or transfer is made.').wait_for()
        expense_card.get_by_role('button', name='Approve').click()
        app.goto(B + '/app/#finance')
        app.get_by_text('Approved expenses').wait_for()
        app.locator('b').filter(has_text='£12.34').wait_for()
        browser.close()
finally:
    server.terminate()
    shutil.rmtree(copy.parent, ignore_errors=True)

for problem in problems:
    print(problem)
print(f'{len(problems)} problem(s)')
raise SystemExit(1 if problems else 0)
