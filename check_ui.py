"""Exercise existing routes and a local, persistent report-to-delivery workflow."""
import os
from datetime import datetime, timedelta
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


BASE = os.environ.get('WARMCONNECT_TEST_WEB', 'http://127.0.0.1:5174').rstrip('/')
ROUTES = (
    '/', '/signin', '/home', '/request', '/report', '/review', '/nearby', '/map',
    '/requests/unknown', '/offer', '/donate', '/donations/track', '/volunteer',
    '/pledge/unknown', '/commitment', '/ngo', '/pickup', '/distribution', '/ai',
    '/ai/update', '/chats/Riya', '/chats', '/my-requests', '/confirm', '/impact',
    '/rewards', '/certificate', '/profile', '/notifications', '/settings',
    '/opportunities', '/opportunities/new', '/opportunities/unknown',
)


def visit(page, route):
    page.goto(BASE + route)
    expect(page.locator('h1')).to_be_visible()


def fixture(page, role):
    visit(page, '/signin')
    page.get_by_role('button', name=f'Continue as {role}', exact=True).click()
    page.wait_for_url('**/home')


def verify_layouts(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    for width in (1440, 390):
        page.set_viewport_size({'width': width, 'height': 900})
        for route in ROUTES:
            visit(page, route)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, route)
            page.wait_for_function('Array.from(document.images).filter(image => !image.classList.contains("leaflet-tile")).every(image => image.complete && image.naturalWidth > 0)')
    result = page.request.get(BASE + '/assets/winter-service.pdf')
    assert result.ok and result.body().startswith(b'%PDF') and b'%%EOF' in result.body()
    assert not errors, errors


def verify_delivery(browser):
    reporter = browser.new_page()
    donor = browser.new_page()
    guest = browser.new_page()
    due = (datetime.now() + timedelta(days=2)).strftime('%Y-%m-%dT%H:%M')
    delivery = (datetime.now() + timedelta(hours=4)).strftime('%Y-%m-%dT%H:%M')
    description = 'Local browser integration fixture ' + uuid4().hex[:12]
    fixture(reporter, 'reporter')
    visit(reporter, '/request')
    reporter.get_by_role('button', name='Someone else', exact=True).click()
    reporter.get_by_label('Describe the need').fill(description)
    reporter.get_by_label('Area / address', exact=True).fill('Private browser fixture address')
    reporter.get_by_label('State', exact=True).select_option('Rajasthan')
    reporter.get_by_label('City', exact=True).select_option('Jaipur')
    expect(reporter.get_by_label('What do you need?').locator('option', has_text='Volunteering')).to_have_count(0)
    expect(reporter.get_by_label('Reporter availability')).to_have_count(0)
    reporter.get_by_text('Enter coordinates or landmark', exact=True).click()
    reporter.get_by_label('Latitude').fill('26.921234')
    reporter.get_by_label('Longitude').fill('75.801234')
    reporter.get_by_text('Optional details', exact=True).click()
    reporter.get_by_label('Required by').fill(due)
    reporter.get_by_label('Private contact for coordination (required)').fill('reporter@example.invalid')
    reporter.get_by_role('button', name='Increase quantity', exact=True).click()
    reporter.get_by_role('button', name='Review request').click()
    expect(reporter.get_by_text('Private browser fixture address, Jaipur, Rajasthan')).to_be_visible()
    reporter.get_by_role('link', name='Edit', exact=True).click()
    expect(reporter.get_by_label('Area / address', exact=True)).to_have_value('Private browser fixture address')
    expect(reporter.get_by_label('City', exact=True)).to_have_value('Jaipur')
    reporter.get_by_role('button', name='Review request').click()
    reporter.get_by_role('button', name='Post request').click()
    reporter.wait_for_url('**/requests/*')
    request_path = urlsplit(reporter.url).path

    visit(guest, request_path)
    expect(guest.get_by_text(description)).to_be_visible()
    expect(guest.get_by_text('Private browser fixture address')).to_have_count(0)
    expect(guest.get_by_text('2 available', exact=True)).to_be_visible()

    fixture(donor, 'donor')
    visit(donor, request_path)
    donor.get_by_role('link', name='Help personally').click()
    donor.get_by_label('Delivery time').fill(delivery)
    donor.get_by_role('button', name='Pledge 1 blankets').click()
    donor.get_by_role('button', name='Submit for confirmation').click()
    expect(donor.get_by_text('1 awaiting confirmation.')).to_be_visible()
    commitment_url=donor.url
    donor.get_by_role('link', name='Message about this contribution').click()
    chat_path=urlsplit(donor.url).path
    donor.get_by_role('textbox', name='Message').fill('Local test delivery update')
    donor.get_by_role('button', name='Send message').click()
    expect(donor.get_by_text('Local test delivery update',exact=True)).to_be_visible()
    visit(reporter,chat_path)
    expect(reporter.get_by_text('Local test delivery update',exact=True)).to_be_visible()
    visit(guest,chat_path)
    expect(guest.get_by_role('link',name='Sign in to see this conversation')).to_be_visible()
    donor.goto(commitment_url)
    donor.get_by_role('link', name='Contact reporter').click()
    expect(donor.get_by_text('Private browser fixture address')).to_be_visible()

    visit(reporter, '/my-requests')
    allocation_id=chat_path.rsplit('/',1)[-1]
    reporter.locator('a[href="/confirm?allocation='+allocation_id+'"]').click()
    reporter.get_by_role('button', name='Confirm 1 blankets').click()
    reporter.wait_for_url('**/my-requests')
    visit(guest,request_path)
    expect(guest.get_by_text('1 of 2 delivered', exact=False)).to_be_visible()
    expect(guest.get_by_text('1 available', exact=True)).to_be_visible()
    visit(donor, '/rewards')
    expect(donor.get_by_text('First Spark', exact=True)).to_be_visible()
    donor.get_by_role('link',name='Winter service certificate').click()
    expect(donor.get_by_role('img',name='WarmConnect winter service certificate')).to_be_visible()
    with donor.expect_download() as downloaded:
        donor.get_by_role('button',name='Download PDF').click()
    pdf=downloaded.value.path().read_bytes()
    assert pdf.startswith(b'%PDF-1.4') and pdf.endswith(b'%%EOF')


def verify_volunteering(browser):
    org = browser.new_page()
    donor = browser.new_page()
    title = 'Local browser volunteer fixture ' + uuid4().hex[:12]
    start = (datetime.now() + timedelta(days=1)).strftime('%Y-%m-%dT%H:%M')
    end = (datetime.now() + timedelta(days=1, hours=2)).strftime('%Y-%m-%dT%H:%M')
    fixture(org, 'ngo')
    visit(org, '/ngo')
    org.get_by_role('button', name='Grouped demand').click()
    expect(org.get_by_text('available to pledge across', exact=False).first).to_be_visible()
    org.get_by_role('link', name='Publish an activity').click()
    org.get_by_label('Activity title').fill(title)
    org.get_by_label('Description', exact=True).fill('Collect winter supplies for local distribution.')
    org.get_by_label('Area / address', exact=True).fill('Browser test locality')
    org.get_by_label('State', exact=True).select_option('Rajasthan')
    org.get_by_label('City', exact=True).select_option('Jaipur')
    org.get_by_text('Enter coordinates or landmark', exact=True).click()
    org.get_by_label('Latitude').fill('26.92')
    org.get_by_label('Longitude').fill('75.80')
    org.get_by_label('Starts at').fill(start)
    org.get_by_label('Ends at').fill(end)
    org.get_by_label('Public organisation contact').fill('volunteer@example.invalid')
    org.get_by_role('button', name='Publish activity').click()
    expect(org.get_by_role('heading', name=title)).to_be_visible()

    fixture(donor, 'donor')
    visit(donor, '/volunteer')
    donor.get_by_role('link', name='Organisation activities').click()
    donor.get_by_role('link', name=title).click()
    donor.get_by_role('button', name='Express interest').click()
    expect(donor.get_by_role('button', name='Withdraw interest')).to_be_visible()
    donor.reload()
    expect(donor.get_by_role('button', name='Withdraw interest')).to_be_visible()
    visit(donor, '/map')
    expect(donor.get_by_role('link', name='OpenStreetMap contributors')).to_be_visible()
    expect(donor.locator('.leaflet-overlay-pane path').first).to_be_visible()
    visit(donor, '/impact')
    expect(donor.get_by_text('Resources distributed', exact=True)).to_be_visible()


if __name__ == '__main__':
    with sync_playwright() as browser_tools:
        browser = browser_tools.chromium.launch(channel='msedge', headless=True)
        verify_layouts(browser.new_page())
        verify_delivery(browser)
        verify_volunteering(browser)
        browser.close()
    print('Passed desktop and mobile routes, partial delivery, chat, certificate, geographic grouping, volunteering, map and impact.')
