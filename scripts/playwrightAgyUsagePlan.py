"""Run against an isolated test instance; credentials stay in local environment."""
import json, os, pathlib, subprocess, tempfile, time
from playwright.sync_api import sync_playwright
BASE=os.environ.get('CODING_AGENT_CONSOLE_TEST_URL','http://127.0.0.1:1826/codex_web_cursor/')
from urllib.parse import urlsplit
PREFIX=urlsplit(BASE).path.rstrip("/")
cfg=json.loads(subprocess.check_output(['node','-e',"console.log(JSON.stringify(require('node:util').parseEnv(require('fs').readFileSync('.env.local','utf8'))))"]))
root=tempfile.mkdtemp(prefix='agy-browser-')
subprocess.run(['git','init',root],check=True,capture_output=True)
with sync_playwright() as p:
 b=p.chromium.launch(headless=True,executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'),args=['--no-sandbox'])
 context=b.new_context(viewport={'width':1440,'height':1000});page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 try:
  page.goto(BASE,wait_until='networkidle')
  page.locator('input[placeholder="Password or token"]').fill(cfg.get('CODEX_WEB_PASSWORD') or cfg['CODEX_WEB_TOKEN']);page.get_by_role('button',name='Sign in',exact=True).click();page.locator('.appShell').wait_for(timeout=60000)
  page.evaluate('''([prefix,cwd])=>{ const ns=prefix+':coding-agent-console:'+prefix+'.'; localStorage.setItem(ns+'cwd',cwd); localStorage.setItem(ns+'recentDirs',JSON.stringify([cwd])); localStorage.setItem(ns+'provider','agy');localStorage.setItem('coding-agent-console.provider','OLD_INSTANCE_SENTINEL');}''',[PREFIX,root])
  page.reload(wait_until='networkidle');page.locator('.statusPill.online').wait_for(timeout=60000)
  page.get_by_role('radio',name='Antigravity',exact=True).click()
  for name in ['Codex','Cursor','Claude','Antigravity']: assert page.get_by_role('radio',name=name,exact=True).count()==1
  page.get_by_role('button',name='New Antigravity',exact=True).click()
  composer=page.locator('textarea[placeholder^="Send a task"]')
  page.get_by_role('button',name='Session settings',exact=True).click()
  page.get_by_role('button',name='Model',exact=True).click()
  page.locator('.modelRow').first.wait_for(timeout=30000)
  assert page.locator('.modelRow').count() >= 20
  page.get_by_role('button',name='Gemini 4 Neon (High)',exact=True).click()
  page.get_by_role('button',name='Chat',exact=True).click()
  assert page.locator('.usageDetailsControl').count()==1
  page.locator('.usageDetailsControl').click()
  details=page.get_by_role('region',name='Antigravity usage',exact=True)
  details.wait_for(timeout=30000)
  assert 'Gemini Models' in details.inner_text()
  assert 'Claude and GPT models' in details.inner_text()
  assert '1970' not in details.inner_text()
  details.get_by_role('button',name='Refresh usage',exact=True).click()
  details.get_by_role('button',name='Refresh usage',exact=True).wait_for(timeout=30000)
  page.screenshot(path='/tmp/agy-usage-desktop.png',full_page=True)
  page.set_viewport_size({'width':390,'height':844});page.wait_for_timeout(500)
  assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
  page.screenshot(path='/tmp/agy-usage-mobile.png',full_page=True)
  page.set_viewport_size({'width':1440,'height':1000})
  if os.environ.get('AGY_UI_ONLY') == '1':
   assert page.locator('.runtimeScroll').count()==1
   print(json.dumps({'success':True,'checks':['quota-groups','refresh','desktop','mobile','single-scroll-panel']}))
   raise SystemExit(0)
  page.get_by_role('button',name='Chat',exact=True).click()
  page.get_by_role('button',name='Plan',exact=True).click()
  composer.fill('Create a short two-step plan: when I approve execution, reply exactly AGY_PLAN_EXECUTED; then stop. Use update_steps to track the plan if available. For now present the plan and wait. Do not execute the plan yet. Do not use terminal tools or modify files.')
  page.get_by_role('button',name='Send',exact=True).click()
  execute=page.get_by_role('button',name='Execute plan',exact=True)
  execute.wait_for(timeout=180000)
  assert execute.is_enabled()
  assert not list(pathlib.Path(root).glob('*.txt'))
  page.screenshot(path='/tmp/agy-plan-ready.png',full_page=True)
  page.reload(wait_until='networkidle')
  execute=page.get_by_role('button',name='Execute plan',exact=True)
  execute.wait_for(timeout=60000)
  assert execute.is_enabled()
  execute.click()
  page.locator('.message.agentMessage',has_text='AGY_PLAN_EXECUTED').last.wait_for(timeout=180000)
  page.get_by_role('button',name='Stop',exact=True).wait_for(state='hidden',timeout=60000)
  assert 'active' in (page.get_by_role('button',name='Agent',exact=True).get_attribute('class') or '')
  page.get_by_role('button',name='Usage details',exact=True).click()
  page.get_by_text('Last input',exact=False).first.wait_for(timeout=30000)
  assert 'Context used' in page.locator('body').inner_text()
  page.reload(wait_until='networkidle')
  page.get_by_role('button',name='Usage details',exact=True).click()
  page.get_by_text('Last input',exact=False).first.wait_for(timeout=30000)
  page.screenshot(path='/tmp/agy-token-usage.png',full_page=True)
  assert not errors, errors
  print(json.dumps({'success':True,'workspace':root,'checks':['four-providers','quota-groups','refresh-usage','mobile-usage','plan-approval','plan-refresh','execute-plan','agent-mode','tokens','tokens-refresh']}))
 except Exception:
  page.screenshot(path='/tmp/agy-usage-plan-failure.png',full_page=True);print('FAILURE_UI',page.locator('body').inner_text()[-6500:]);raise
 finally:b.close()
