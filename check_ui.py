from playwright.sync_api import sync_playwright
from pathlib import Path
routes = '/ /signin /home /request /report /review /nearby /map /requests/blankets /offer /donate /donations/track /volunteer /pledge/blankets /commitment /ngo /pickup /distribution /ai /ai/update /chats/Riya /chats /my-requests /confirm /impact /rewards /certificate /profile /notifications /settings'.split()
with sync_playwright() as pw:
    b = pw.chromium.launch(channel='msedge', headless=True)
    p = b.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    for width in (1440,390):
        p.set_viewport_size({'width':width,'height':900})
        for r in routes:
            p.goto('http://127.0.0.1:5173'+r)
            p.locator('h1').wait_for(timeout=8000)
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width,r)
            assert p.locator('img').evaluate_all('(imgs)=>imgs.every(i=>i.complete && i.naturalWidth>0)'), r
            if r=='/':p.screenshot(path='preview-'+str(width)+'.png')
    p.goto('http://127.0.0.1:5173/request')
    p.get_by_role('button',name='Review request').click()
    p.get_by_role('button',name='Post request').click()
    p.get_by_role('link',name='Help personally').click()
    p.get_by_role('button',name='Pledge 2 blankets').click()
    p.get_by_role('button',name='Submit for confirmation').click()
    p.get_by_role('link',name='2 awaiting confirmation').click()
    p.get_by_role('button',name='Confirm 2 blankets').click()
    p.get_by_role('button',name='Closed').click()
    p.get_by_role('link',name='Blankets needed in Bani Park',exact=True).last.wait_for()
    result=p.request.get('http://127.0.0.1:5173/assets/winter-service.pdf')
    assert result.body().startswith(b'%PDF') and b'%%EOF' in result.body()
    assert not errors,errors
    print('Passed 30 routes at two sizes, image checks, request-to-confirmation flow and PDF download.')
    b.close()

