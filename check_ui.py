"""Exercise existing routes and a local, persistent report-to-delivery workflow."""
import os
from datetime import datetime, timedelta
from urllib.parse import parse_qs, urlsplit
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


def mock_places(page):
    feature = {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [75.80, 26.92]},
               'properties': {'name': 'Jaipur', 'osm_value': 'city', 'city': 'Jaipur',
                              'district': 'Sindhi Camp', 'street': 'Station Road',
                              'state': 'Rajasthan', 'countrycode': 'IN'}}
    village = {**feature, 'geometry': {'type': 'Point', 'coordinates': [79.58, 18.84]},
               'properties': {**feature['properties'], 'osm_value': 'village'}}
    page.route('**/photon.komoot.io/api?*', lambda route: route.fulfill(json={'features': [village, feature]}))
    page.route('**/photon.komoot.io/reverse?*', lambda route: route.fulfill(
        json={'features': [{**feature, 'properties': {key: value for key, value in feature['properties'].items()
                                                      if key != 'name'}}]}))


def pick_location(page):
    mock_places(page)
    page.get_by_label('State', exact=True).select_option('Rajasthan')
    page.get_by_label('City', exact=True).select_option('Jaipur')
    page.get_by_role('button', name='Find city on map').click()
    expect(page.get_by_label('City', exact=True)).to_be_enabled()
    page.get_by_label('Choose a location on the map').click(position={'x': 130, 'y': 140})
    expect(page.get_by_label('Area / address', exact=True)).to_have_value('Station Road, Sindhi Camp, Jaipur, Rajasthan')
    expect(page.get_by_label('Area', exact=True)).to_have_count(0)
    expect(page.get_by_label('Latitude', exact=True)).not_to_have_value('')
    expect(page.get_by_label('Longitude', exact=True)).not_to_have_value('')


def verify_city_exploration(browser):
    page = browser.new_page()
    requests = []
    def nearby(route):
        requests.append(parse_qs(urlsplit(route.request.url).query))
        route.fulfill(json=[])

    page.route('**/api/**', lambda route: route.fulfill(json=[]))
    page.route('**/api/requests/nearby*', nearby)
    mock_places(page)
    visit(page, '/nearby')
    expect(page.get_by_text('Choose a city to see nearby requests.')).to_be_visible()
    assert not requests
    city = page.get_by_label('City to explore')
    radius = page.get_by_label('Search radius')
    city.fill('Jaipur')
    page.get_by_role('button', name='Explore city').click()
    expect(page.get_by_text('No requests match these filters in Jaipur.')).to_be_visible()
    assert requests[-1] == {'city': ['Jaipur']}
    radius.select_option('5')
    expect(page.get_by_text('Within 5 km of Jaipur city centre.')).to_be_visible()
    expect(page.get_by_text('No requests match these filters in Jaipur.')).to_be_visible()
    assert requests[-1] == {'city': ['Jaipur'], 'radius': ['5'], 'latitude': ['26.92'], 'longitude': ['75.8']}
    radius.select_option('25')
    expect(page.get_by_text('Within 25 km of Jaipur city centre.')).to_be_visible()
    expect(page.get_by_text('No requests match these filters in Jaipur.')).to_be_visible()
    assert requests[-1]['radius'] == ['25']
    with page.expect_response('**/api/requests/nearby?city=Jaipur'):
        radius.select_option('city')
    expect(page.get_by_text('No requests match these filters in Jaipur.')).to_be_visible()
    assert requests[-1] == {'city': ['Jaipur']}
    city.fill('Pune')
    page.get_by_role('button', name='Explore city').click()
    with page.expect_response('**/api/requests/nearby?city=Pune'):
        page.get_by_role('link', name='Map', exact=True).click()
    expect(page.get_by_role('button', name='View India')).to_be_visible()
    expect(city).to_have_value('Pune')
    assert requests[-1] == {'city': ['Pune']}
    visit(page, '/report')
    page.wait_for_url('**/request')
    pick_location(page)
    page.close()


def verify_current_location(browser):
    context = browser.new_context(permissions=['geolocation'],
                                  geolocation={'latitude': 26.789103, 'longitude': 75.819820})
    page = context.new_page()
    attempts = []

    def reverse(route):
        params = parse_qs(urlsplit(route.request.url).query)
        attempts.append(params)
        if 'countrycode' in params:
            route.fulfill(status=400, json={'message': 'Unknown query parameter countrycode'})
        elif len(attempts) == 1:
            route.fulfill(status=503, json={'message': 'Temporary outage'})
        else:
            route.fulfill(json={'features': [{'geometry': {'coordinates': [75.819056, 26.789493]},
                'properties': {'name': 'Jaipur - Kota Highway', 'district': 'Sitapura',
                               'city': 'jaipur', 'state': 'rajasthan', 'countrycode': 'IN'}}]})

    page.route('**/photon.komoot.io/reverse?*', reverse)
    visit(page, '/request')
    button = page.get_by_role('button', name='Use my current location', exact=True)
    button.click()
    expect(page.get_by_label('State', exact=True)).to_have_value('Rajasthan')
    expect(page.get_by_label('City', exact=True)).to_have_value('Jaipur')
    expect(page.get_by_label('Area / address', exact=True)).to_have_value(
        'Jaipur - Kota Highway, Sitapura, Jaipur, Rajasthan')
    expect(page.get_by_label('Latitude', exact=True)).to_have_value('26.789103')
    expect(page.get_by_label('Longitude', exact=True)).to_have_value('75.819820')
    expect(button).to_be_enabled()
    assert len(attempts) == 2
    assert all('countrycode' not in params for params in attempts)

    page.unroute('**/photon.komoot.io/reverse?*', reverse)
    page.route('**/photon.komoot.io/reverse?*', lambda route: route.fulfill(status=503, json={}))
    button.click()
    expect(page.get_by_role('alert')).to_contain_text('Enter the state, city and area or address manually')
    expect(page.get_by_label('Latitude', exact=True)).to_have_value('26.789103')
    expect(page.get_by_label('Longitude', exact=True)).to_have_value('75.819820')
    expect(button).to_be_enabled()
    page.get_by_label('State', exact=True).select_option('Rajasthan')
    page.get_by_label('City', exact=True).select_option('Jaipur')
    page.get_by_label('Area / address', exact=True).fill('Manually corrected address')
    expect(page.get_by_label('Area / address', exact=True)).to_have_value('Manually corrected address')
    context.close()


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
    description = 'Local browser integration fixture ' + uuid4().hex[:12]
    fixture(reporter, 'reporter')
    visit(reporter, '/request')
    reporter.get_by_role('button', name='Someone else', exact=True).click()
    reporter.get_by_label('Describe the need').fill(description)
    pick_location(reporter)
    reporter.get_by_label('Area / address', exact=True).fill('Private browser fixture address')
    reporter.get_by_text('Optional details', exact=True).click()
    reporter.get_by_label('Required by').fill(due)
    reporter.get_by_label('Contact phone number (required)').fill('+919876543210')
    reporter.get_by_role('spinbutton', name='Quantity', exact=True).fill('2')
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
    expect(guest.get_by_text('+919876543210')).to_have_count(0)
    expect(guest.get_by_text('2 available', exact=True)).to_be_visible()

    fixture(donor, 'donor')
    visit(donor, request_path)
    expect(donor.get_by_role('link', name='+919876543210')).to_be_visible()
    donor.get_by_role('link', name='Help', exact=True).click()
    expect(donor.get_by_label('Delivery time')).to_have_count(0)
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
    visit(donor, '/map?city=Jaipur')
    expect(donor.locator('.leaflet-overlay-pane path').first).to_be_visible()
    visit(donor, '/impact')
    expect(donor.get_by_text('Resources distributed', exact=True)).to_be_visible()


if __name__ == '__main__':
    with sync_playwright() as browser_tools:
        browser = browser_tools.chromium.launch(channel='msedge', headless=True)
        verify_current_location(browser)
        verify_city_exploration(browser)
        verify_layouts(browser.new_page())
        verify_delivery(browser)
        verify_volunteering(browser)
        browser.close()
    print('Passed desktop and mobile routes, partial delivery, chat, certificate, geographic grouping, volunteering, map and impact.')
