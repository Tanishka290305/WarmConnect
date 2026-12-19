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
    setup = page.get_by_role('heading', name='Complete your profile')
    expect(setup.or_(page.locator('header .bar'))).to_be_visible()
    if setup.is_visible():
        page.get_by_label('Name (required)').fill('Local ' + role)
        page.get_by_label('Location (city or town, required)').fill('Jaipur')
        page.get_by_role('button', name='Save profile and continue').click()
    page.wait_for_url('**/ngo' if role == 'ngo' else '**/home')
    expect(page.locator('header .bar')).to_be_visible()


PLACE = {'address': 'Private browser fixture address', 'area': 'Sindhi Camp',
         'city': 'Jaipur', 'state': 'Rajasthan', 'latitude': 26.92, 'longitude': 75.8}
PLACE_LABEL = 'Private browser fixture address, Sindhi Camp, Jaipur, Rajasthan'


def mock_places(page):
    def suggest(route):
        query = parse_qs(urlsplit(route.request.url).query)['q'][0]
        route.fulfill(json=[{'id': query, 'label': query + ', Rajasthan'}])

    page.route('**/api/places/search?*', suggest)
    page.route('**/api/places/details?*', lambda route: route.fulfill(json=PLACE))


def pick_location(page, name='Location'):
    mock_places(page)
    search = page.get_by_role('textbox', name=name, exact=True)
    if not search.is_visible():
        page.get_by_role('button', name='Change', exact=True).click()
    search.fill('Sitapura')
    page.get_by_role('button', name='Sitapura, Rajasthan', exact=True).click()
    expect(page.get_by_role('button', name='Change', exact=True)).to_be_visible()
    expect(page.get_by_label('Latitude', exact=True)).to_have_count(0)


def verify_city_exploration(browser):
    page = browser.new_page()
    requests = []

    def nearby(route):
        requests.append(parse_qs(urlsplit(route.request.url).query))
        route.fulfill(json=[])

    page.route('**/api/**', lambda route: route.fulfill(json=[]))
    page.route('**/api/requests/nearby*', nearby)
    page.route('**/api/impact', lambda route: route.fulfill(json={'peopleHelped': 0}))
    page.route('**/api/profile', lambda route: route.fulfill(json={
        'id': 'mock-donor', 'name': 'Local donor', 'email': 'donor@example.invalid', 'phone': '',
        'city': 'Jaipur', 'state': 'Rajasthan', 'preferences': {}, 'saved': [], 'organisationId': None,
    }))
    fixture(page, 'donor')
    visit(page, '/nearby')
    expect(page.get_by_text('No requests match these filters in Jaipur.')).to_be_visible()
    assert requests[-1] == {'city': ['Jaipur']}
    pick_location(page, 'Explore location')
    expect(page.get_by_text('Within 10 km of Sindhi Camp, Jaipur, Rajasthan.')).to_be_visible()
    expect(page.get_by_text('No requests match these filters in Jaipur.')).to_be_visible()
    assert requests[-1] == {'radius': ['10'], 'latitude': ['26.92'], 'longitude': ['75.8']}
    with page.expect_response(lambda response: '/requests/nearby?' in response.url and 'radius=5' in response.url):
        page.get_by_label('Search radius').select_option('5')
    assert requests[-1]['radius'] == ['5']
    page.get_by_role('link', name='Map', exact=True).click()
    expect(page.get_by_role('button', name='View India')).to_be_visible()
    expect(page.get_by_role('button', name='Change', exact=True)).to_be_visible()
    page.close()


def verify_place_failure(browser):
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    fixture(page, 'reporter')
    mock_places(page)
    page.route('**/api/places/search?*', lambda route: route.fulfill(
        status=503, json={'message': 'Place search is temporarily unavailable.'}))
    visit(page, '/request')
    search = page.get_by_role('textbox', name='Location', exact=True)
    expect(search).to_be_visible()
    search.fill('Sita')
    expect(page.get_by_role('alert').filter(has_text='Place search is temporarily unavailable.')).to_be_visible()
    page.unroute('**/api/places/search?*')
    pick_location(page)
    expect(page.get_by_text(PLACE_LABEL, exact=True)).to_be_visible()
    page.close()


def verify_current_location(browser):
    page = browser.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True,
                            geolocation={'latitude': PLACE['latitude'], 'longitude': PLACE['longitude'], 'accuracy': 12},
                            permissions=['geolocation'])

    def reverse(route):
        assert route.request.post_data_json == {'latitude': PLACE['latitude'], 'longitude': PLACE['longitude']}
        route.fulfill(json=PLACE)

    page.route('**/api/places/reverse', reverse)
    fixture(page, 'reporter')
    visit(page, '/request')
    expect(page.get_by_role('heading', name='Address (required)', exact=True)).to_have_count(0)
    current = page.get_by_role('button', name='Use my current location', exact=True)
    expect(current).to_have_count(0)
    page.get_by_role('textbox', name='Location', exact=True).click()
    current.tap()
    expect(page.get_by_text(PLACE_LABEL, exact=True)).to_be_visible()
    page.get_by_role('button',name='Change',exact=True).click()
    expect(page.get_by_text('Location data sources', exact=True)).to_have_count(0)
    expect(page.get_by_role('button', name='Keep selected location', exact=True)).to_have_count(0)
    page.get_by_role('textbox', name='Location', exact=True).press('Escape')
    expect(page.get_by_text(PLACE_LABEL, exact=True)).to_be_visible()
    page.get_by_role('button',name='Change',exact=True).click()
    pick_location(page)
    expect(page.get_by_text(PLACE_LABEL, exact=True)).to_be_visible()
    page.close()


def verify_layouts(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    fixture(page, 'reporter')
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
    reporter.get_by_text('Optional details', exact=True).click()
    reporter.get_by_label('Required by').fill(due)
    reporter.get_by_label('Contact phone number (required)').fill('+919876543210')
    reporter.get_by_role('textbox', name='Quantity', exact=True).fill('2')
    reporter.get_by_role('button', name='Review request').click()
    expect(reporter.locator('main')).to_contain_text(PLACE_LABEL)
    reporter.get_by_role('link', name='Edit', exact=True).click()
    expect(reporter.get_by_role('button', name='Change', exact=True)).to_be_visible()
    expect(reporter.locator('main')).to_contain_text(PLACE_LABEL)
    reporter.get_by_role('button', name='Review request').click()
    reporter.get_by_role('button', name='Post request').click()
    reporter.wait_for_url('**/requests/*')
    request_path = urlsplit(reporter.url).path

    visit(guest, request_path)
    expect(guest.get_by_role('heading', name='Welcome')).to_be_visible()
    assert urlsplit(guest.url).path == '/signin'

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
    expect(donor.locator('.message-sender').last).not_to_have_text('')
    visit(reporter,chat_path)
    expect(reporter.get_by_text('Local test delivery update',exact=True)).to_be_visible()
    visit(guest,chat_path)
    expect(guest.get_by_role('heading', name='Welcome')).to_be_visible()
    donor.goto(commitment_url)
    donor.get_by_role('link', name='Contact reporter').click()
    expect(donor.get_by_text('Private browser fixture address')).to_be_visible()

    visit(reporter, '/my-requests')
    allocation_id=chat_path.rsplit('/',1)[-1]
    reporter.locator('a[href="/confirm?allocation='+allocation_id+'"]').click()
    reporter.get_by_role('button', name='Confirm 1 blankets').click()
    reporter.wait_for_url('**/my-requests')
    visit(donor,request_path)
    expect(donor.get_by_text('1 of 2 delivered', exact=False)).to_be_visible()
    expect(donor.get_by_text('1 available', exact=True)).to_be_visible()
    visit(donor, '/rewards')
    expect(donor.get_by_text('First Spark', exact=True)).to_be_visible()
    donor.get_by_role('link',name='Winter service certificate').click()
    expect(donor.get_by_role('img',name='WarmConnect winter service certificate')).to_be_visible()
    with donor.expect_download() as downloaded:
        donor.get_by_role('button',name='Download PDF').click()
    pdf=downloaded.value.path().read_bytes()
    assert pdf.startswith(b'%PDF-1.4') and pdf.endswith(b'%%EOF')


def verify_ngo_navigation(browser):
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    fixture(page, 'ngo')
    pages = [('Donations', 'Donations'), ('Requests', 'Requests'),
             ('Community Impact', 'Community impact')]
    shortcuts = [('Assistant', 'WarmConnect AI'), ('Chats', 'Chats')]
    navigation = page.get_by_role('navigation', name='Main navigation')
    expect(navigation.get_by_role('link')).to_have_text([label for label, _ in pages])
    for label, title in pages:
        navigation.get_by_role('link', name=label, exact=True).click()
        expect(page.get_by_role('heading', level=1, name=title, exact=True)).to_be_visible()
    header = page.locator('header .bar-tools')
    expect(header.get_by_role('link')).to_have_count(3)
    for label in ('Chats', 'Notifications', 'Profile'):
        header.get_by_role('link', name=label, exact=True).click()
        expect(page.get_by_role('heading', level=1, name=label, exact=True)).to_be_visible()
    navigation.get_by_role('link', name='Requests', exact=True).click()
    assistant = page.get_by_role('button', name='AI assistant', exact=True)
    expect(assistant).to_have_css('position', 'fixed')
    assistant.click()
    expect(page.get_by_role('dialog', name='WarmConnect AI')).to_be_visible()
    expect(page.get_by_role('heading', level=1, name='Requests')).to_be_visible()
    page.get_by_role('button', name='Close assistant', exact=True).click()
    for hidden in ('/home', '/nearby', '/map', '/offer', '/donate', '/volunteer',
                   '/rewards', '/certificate', '/settings', '/opportunities', '/opportunities/new'):
        page.goto(BASE + hidden)
        page.wait_for_url('**/ngo')
        expect(page.get_by_role('heading', name='Donations', exact=True)).to_be_visible()
    page.set_viewport_size({'width': 390, 'height': 844})
    mobile = page.get_by_role('navigation', name='Mobile navigation')
    expect(mobile.get_by_role('link')).to_have_text([label for label, _ in pages + shortcuts])
    page.get_by_role('button', name='Toggle navigation').click()
    expect(page.get_by_role('navigation', name='Menu navigation').get_by_role('link')).to_have_text([label for label, _ in pages])
    page.get_by_role('button', name='Toggle navigation').click()
    for label, title in pages + shortcuts:
        mobile.get_by_role('link', name=label, exact=True).click()
        expect(page.get_by_role('heading', level=1, name=title, exact=True)).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), label
    header.get_by_role('link', name='Notifications').click()
    expect(page.get_by_role('heading', name='Notifications')).to_be_visible()
    header.get_by_role('link', name='Profile', exact=True).click()
    expect(page.get_by_role('heading', name='Profile', exact=True)).to_be_visible()
    page.close()


def verify_volunteering(browser):
    org = browser.new_page()
    donor = browser.new_page()
    title = 'Local browser volunteer fixture ' + uuid4().hex[:12]
    start = (datetime.now().astimezone() + timedelta(days=1)).isoformat()
    end = (datetime.now().astimezone() + timedelta(days=1, hours=2)).isoformat()
    fixture(org, 'ngo')
    visit(org, '/ngo')
    org.get_by_role('navigation', name='Main navigation').get_by_role('link', name='Requests').click()
    expect(org.get_by_role('heading', name='Requests', exact=True)).to_be_visible()
    activity = org.request.post(BASE + '/api/opportunities', headers={
        'Authorization': 'Bearer local-ngo', 'Idempotency-Key': uuid4().hex,
    }, data={'title': title, 'description': 'Collect winter supplies for local distribution.',
             'category': 'Blanket distribution', 'location': {'area': 'Browser test locality', 'city': 'Jaipur',
             'state': 'Rajasthan', 'latitude': 26.92, 'longitude': 75.80}, 'startsAt': start,
             'endsAt': end, 'volunteersRequired': 1, 'contact': 'volunteer@example.invalid'})
    assert activity.status == 201, activity.text()

    fixture(donor, 'donor')
    visit(donor, '/volunteer')
    expect(donor.get_by_role('heading', name='Help in person')).to_be_visible()
    expect(donor.get_by_label('Category').locator('option')).to_have_text([
        'All categories', 'Blankets', 'Food', 'Clothes', 'Animal assistance', 'Medical assistance',
    ])
    expect(donor.get_by_label('Beneficiary')).to_have_count(0)
    expect(donor.get_by_role('button', name='Nearby', exact=True)).to_have_count(0)
    expect(donor.get_by_role('button', name='My activity')).to_have_count(0)
    expect(donor.get_by_role('checkbox', name='Items available to pledge')).to_have_count(0)
    expect(donor.get_by_role('link', name='Organisation activities')).to_have_count(0)
    visit(donor, '/opportunities')
    pick_location(donor, 'Explore location')
    donor.get_by_role('link', name=title).click()
    donor.get_by_role('button', name='Express interest').click()
    expect(donor.get_by_role('button', name='Withdraw interest')).to_be_visible()
    donor.reload()
    expect(donor.get_by_role('button', name='Withdraw interest')).to_be_visible()
    visit(donor, '/map?city=Jaipur')
    donor.get_by_role('button', name='Filters').click()
    expect(donor.get_by_label('Beneficiary')).to_be_visible()
    expect(donor.locator('.leaflet-overlay-pane path').first).to_be_visible()
    visit(donor, '/impact')
    expect(donor.get_by_text('Resources distributed', exact=True)).to_be_visible()


def verify_request_autofill(browser):
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    extraction = {'beneficiary': 'Animal', 'summary': 'Bedding for three puppies.', 'questions': [],
                  'urgent': True, 'beneficiaryCount': 3, 'requiredBy': '2030-12-20T11:30:00+00:00',
                  'locationHint': 'Vaishali Nagar, Jaipur',
                  'items': [{'name': 'Bedding', 'category': 'Animal assistance', 'quantity': 2,
                             'specifications': 'Washable'}]}
    requests = []

    def extract(route):
        requests.append(route.request.post_data_json['text'])
        route.fulfill(json=extraction)

    page.route('**/api/ai/extract', extract)
    mock_places(page)
    fixture(page, 'reporter')
    visit(page, '/request')
    description = page.get_by_label('Describe the need')
    description.fill('Three puppies urgently need two washable bedding mats in Vaishali Nagar, Jaipur.')
    page.get_by_role('button', name='Fill it automatically with AI').click()
    expect(page.get_by_role('button', name='Animal', exact=True)).to_have_attribute('aria-pressed', 'true')
    expect(page.get_by_role('button', name='Animal assistance', exact=True)).to_have_attribute('aria-pressed', 'true')
    expect(page.get_by_label('Quantity', exact=True)).to_have_value('2')
    expect(page.get_by_label('Number of beneficiaries')).to_have_value('3')
    expect(page.get_by_label('Required by')).not_to_have_value('')
    expect(page.get_by_label('Urgent request')).to_be_checked()
    expect(page.get_by_label('Location', exact=True)).to_have_value('Vaishali Nagar, Jaipur')
    expect(page.get_by_label('Item details (optional)')).to_have_value('Washable')
    page.get_by_label('Quantity', exact=True).fill('4')
    description.fill('Three puppies urgently need washable bedding in Vaishali Nagar, Jaipur.')
    expect(page.get_by_text('Review the suggested fields and confirm the location before continuing.')).to_be_visible()
    expect(page.get_by_label('Quantity', exact=True)).to_have_value('4')
    assert len(requests) == 2, requests
    page.get_by_label('Item details (optional)').fill('Machine washable')
    page.get_by_role('button', name='Vaishali Nagar, Jaipur, Rajasthan', exact=True).click()
    page.get_by_label('Contact phone number (required)').fill('9876543210')
    page.get_by_role('button', name='Review request', exact=True).click()
    page.wait_for_url('**/review')
    expect(page.get_by_text('Machine washable', exact=False)).to_be_visible()
    page.close()


def verify_donation_autofill(browser):
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    extraction = {'summary': 'Quilts and jackets available for donation.', 'questions': [],
                  'beneficiary': '', 'locationHint': 'Sitapura, Jaipur',
                  'items': [{'name': 'Quilts', 'category': 'Blankets', 'quantity': 2, 'specifications': 'Clean'},
                            {'name': 'Jackets', 'category': 'Clothes', 'quantity': 5, 'specifications': 'Adult sizes'}]}
    requests = []

    def extract(route):
        draft_request = route.request.post_data_json
        assert draft_request['mode'] == 'offer'
        requests.append(draft_request['text'])
        route.fulfill(json=extraction)

    page.route('**/api/ai/extract', extract)
    mock_places(page)
    fixture(page, 'donor')
    visit(page, '/donate')
    description = page.get_by_role('textbox', name='Describe your donation (optional)', exact=True)
    description.fill('Two clean quilts and five adult jackets for pickup in Sitapura, Jaipur.')
    page.get_by_role('button', name='Fill it automatically with AI').click()
    categories = page.get_by_role('group', name='Resource category', exact=True)
    expect(categories.nth(0).get_by_role('button', name='Blankets', exact=True)).to_have_attribute('aria-pressed', 'true')
    expect(categories.nth(1).get_by_role('button', name='Clothes', exact=True)).to_have_attribute('aria-pressed', 'true')
    quantities = page.get_by_label('Quantity', exact=True)
    expect(quantities.nth(0)).to_have_value('2')
    expect(quantities.nth(1)).to_have_value('5')
    expect(page.get_by_label('Pickup location', exact=True)).to_have_value('Sitapura, Jaipur')
    quantities.nth(0).fill('3')
    page.get_by_label('Item details (optional)', exact=True).nth(1).fill('Adult sizes, packed separately')
    description.fill('Clean quilts and adult jackets for pickup in Sitapura, Jaipur.')
    expect(page.get_by_text('Review your items and confirm the pickup location.')).to_be_visible()
    assert len(requests) == 2, requests
    page.get_by_role('button', name='Sitapura, Jaipur, Rajasthan', exact=True).click()
    page.get_by_label('Private contact for coordination (required)').fill('donor@example.invalid')
    with page.expect_response(lambda response: urlsplit(response.url).path == '/api/offers' and
                             response.request.method == 'POST') as saved:
        page.get_by_role('button', name='List donation', exact=True).click()
    assert saved.value.status == 201, saved.value.text()
    offers = saved.value.json()['offers']
    assert [(item['name'], item['total'], item['specifications']) for item in offers] == [
        ('Quilts', 3, 'Clean'), ('Jackets', 5, 'Adult sizes, packed separately')]
    page.wait_for_url('**/donations/track?offer=*')
    page.close()


def verify_smart_matching(browser):
    page = browser.new_page(viewport={'width': 1360, 'height': 900})
    tag = 'Winter bedding ' + uuid4().hex[:10]
    area = 'Matching ' + uuid4().hex[:8]
    location = {**PLACE, 'area': area}

    def post(path, role, data):
        response = page.request.post(BASE + '/api/' + path, headers={
            'Authorization': 'Bearer local-' + role, 'Idempotency-Key': uuid4().hex}, data=data)
        assert response.status == 201, response.text()
        return response.json()

    need = post('requests', 'reporter', {'description': tag, 'beneficiary': 'Someone else',
         'location': location, 'contact': 'private@example.invalid', 'urgent': True,
         'items': [{'name': 'Warm bedding', 'category': 'Blankets', 'quantity': 17}]})
    for qty in (5, 5, 7, 1):
        post('offers', 'donor', {'location': location, 'contact': 'donor@example.invalid',
             'items': [{'name': 'Unused quilts', 'category': 'Blankets', 'quantity': qty}]})
    path = '/api/smart-matching/' + need['items'][0]['id']
    eligible = page.request.get(BASE + path, params={'mode': 'manual', 'q': area},
                                headers={'Authorization': 'Bearer local-ngo'}).json()
    ranked = sorted(eligible['offers'], key=lambda offer: -offer['available'])
    recommended = [{**offer, 'score': 90, 'reason': 'Quilts can meet this bedding request.'} for offer in ranked]
    page.route('**' + path + '?mode=ai&*', lambda route: route.fulfill(json={**eligible, 'offers': recommended}))
    fixture(page, 'ngo')
    visit(page, '/ngo/requests')
    page.locator('article').filter(has_text=area).get_by_role('link',name='View request',exact=False).click()
    expect(page.get_by_text('Request status',exact=True)).to_be_visible()
    expect(page.get_by_role('heading',name='Smart Matching',exact=True)).to_be_visible()
    plan = page.get_by_role('region', name='Reservation plan')
    expect(plan.get_by_text('17 of 17 units selected')).to_be_visible()
    expect(page.locator('.sm-map')).to_have_count(0)
    page.set_viewport_size({'width':390,'height':844})
    page.get_by_role('button',name='Switch 1 unit',exact=True).click()
    expect(plan.get_by_text('17 of 17 units selected')).to_be_visible()
    expect(plan.get_by_role('spinbutton',name='Units to reserve for Unused quilts (1 available)',exact=True)).to_have_value('1')
    split = plan.get_by_role('spinbutton',name='Units to reserve for Unused quilts (5 available)',exact=True)
    expect(split.last).to_have_value('4')
    page.get_by_text('Filters',exact=False).filter(has_text='Within 25 km').click()
    page.get_by_label('Search donor locations or items').fill(area)
    expect(plan.get_by_role('spinbutton',name='Units to reserve for Unused quilts (1 available)',exact=True)).to_have_value('1')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.get_by_role('button',name='Manual matching').click()
    expect(plan.get_by_text('0 of 17 units selected')).to_be_visible()
    for qty in (5, 5, 7):
        page.get_by_role('button',name=f'Add {qty} units',exact=True).first.click()
    expect(plan.get_by_text('17 of 17 units selected')).to_be_visible()
    plan.get_by_role('button',name='Show on map').first.click()
    expect(page.locator('.sm-donor.active')).to_have_count(1)
    expect(page.locator('.sm-map .leaflet-overlay-pane path')).to_have_count(9)
    page.get_by_role('button',name='Reserve 17 units',exact=True).click()
    expect(page.get_by_text('17 units reserved for delivery.',exact=True)).to_be_visible()
    page.close()


if __name__ == '__main__':
    with sync_playwright() as browser_tools:
        browser = browser_tools.chromium.launch(channel='msedge', headless=True)
        verify_place_failure(browser)
        verify_current_location(browser)
        verify_city_exploration(browser)
        verify_layouts(browser.new_page())
        verify_delivery(browser)
        verify_request_autofill(browser)
        verify_donation_autofill(browser)
        verify_smart_matching(browser)
        verify_ngo_navigation(browser)
        verify_volunteering(browser)
        browser.close()
    print('Passed desktop and mobile routes, partial delivery, chat, certificate, geographic grouping, volunteering, map and impact.')
