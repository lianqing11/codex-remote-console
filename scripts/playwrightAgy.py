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
  composer.fill('Remember IRIS_918. Reply exactly AGY_BROWSER_OK. Do not use tools or modify files.')
  page.get_by_role('button',name='Send',exact=True).click()
  page.locator('.message.agentMessage',has_text='AGY_BROWSER_OK').last.wait_for(timeout=150000)
  page.get_by_role('button',name='Stop',exact=True).wait_for(state='hidden',timeout=30000)
  page.get_by_role('button',name='Plan',exact=True).click()
  composer.fill('What code did I ask you to remember? Reply only with that code. Do not use tools.')
  page.get_by_role('button',name='Send',exact=True).click()
  page.locator('.message.agentMessage',has_text='IRIS_918').last.wait_for(timeout=150000)
  page.get_by_role('button',name='Stop',exact=True).wait_for(state='hidden',timeout=30000)
  page.reload(wait_until='networkidle');page.locator('.message.agentMessage',has_text='IRIS_918').last.wait_for(timeout=60000)
  assert page.evaluate("localStorage.getItem('coding-agent-console.provider')")=='OLD_INSTANCE_SENTINEL'
  composer=page.locator('textarea[placeholder^="Send a task"]')
  page.get_by_role('button',name='Agent',exact=True).click()
  composer.fill('Use a terminal tool to run pwd. Do not modify files.')
  page.get_by_role('button',name='Send',exact=True).click()
  page.get_by_text('Antigravity permission',exact=True).wait_for(timeout=90000)
  print('PERMISSION_UI',page.locator('body').inner_text()[-4500:])
  page.screenshot(path='/tmp/agy-browser-permission.png',full_page=True)
  # Dismiss safely, exercising the native cancellation outcome.
  page.get_by_role('button',name='Cancel',exact=True).click()
  page.get_by_role('button',name='Stop',exact=True).wait_for(state='hidden',timeout=60000)
  composer.fill('Explain in detail how a compiler works, with at least twenty sections. Do not use tools.')
  page.get_by_role('button',name='Send',exact=True).click();page.get_by_role('button',name='Stop',exact=True).wait_for(timeout=30000);page.get_by_role('button',name='Stop',exact=True).click();page.get_by_role('button',name='Stop',exact=True).wait_for(state='hidden',timeout=30000)
  page.screenshot(path='/tmp/agy-browser-desktop.png',full_page=True)
  page.set_viewport_size({'width':390,'height':844});page.wait_for_timeout(500);page.screenshot(path='/tmp/agy-browser-mobile.png',full_page=True)
  assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
  assert not errors,errors
  print(json.dumps({'success':True,'url':page.url,'workspace':root,'checks':['four-providers','live-chat','continuation','refresh','storage-isolation','model-selection','plan-mode','permission-ui','stop','mobile']}))
 except Exception:
  page.screenshot(path='/tmp/agy-browser-failure.png',full_page=True);print('FAILURE_UI',page.locator('body').inner_text()[-5500:]);raise
 finally:b.close()
