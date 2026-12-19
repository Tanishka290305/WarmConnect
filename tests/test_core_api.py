"""P0 HTTP integration tests. Run against a dedicated DynamoDB Local-backed fixture server."""
import json
import base64
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from threading import Barrier
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from uuid import uuid4


API = os.environ.get('WARMCONNECT_TEST_API')
LOC = {'area': 'Sindhi Camp', 'city': 'Jaipur', 'latitude': 26.9201,
       'longitude': 75.8035, 'address': 'Private test pickup address'}


def when(hours):
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).isoformat(timespec='seconds')


def call(method, path, user='', data=None, key=None):
    headers = {'Content-Type': 'application/json'}
    if user:
        headers['Authorization'] = 'Bearer local-' + user
    if data is not None:
        headers['Idempotency-Key'] = key or uuid4().hex
    request = Request(API + path, method=method, headers=headers,
                      data=json.dumps(data).encode() if data is not None else None)
    try:
        with urlopen(request, timeout=10) as result:
            return result.status, json.load(result)
    except HTTPError as result:
        return result.code, json.load(result)


@unittest.skipUnless(API, 'Set WARMCONNECT_TEST_API to a dedicated fixture server URL.')
class CoreAPI(unittest.TestCase):
    def test_request_phone_and_pledge_without_delivery_time(self):
        phone = '+91 98765 43210'
        body = {'beneficiary': 'Someone else', 'description': 'Phone fixture ' + uuid4().hex,
                'location': LOC, 'contact': phone, 'requiredBy': when(24),
                'items': [{'category': 'Blankets', 'name': 'Blanket', 'quantity': 2}]}
        status, posted = call('POST', '/requests', 'reporter', body)
        self.assertEqual(status, 201, posted)
        path = '/requests/' + posted['id']
        self.assertNotIn('contactPhone', call('GET', path)[1])
        self.assertEqual(call('GET', path, 'donor')[1]['contactPhone'], phone)
        status, pledge = call('POST', '/allocations', 'donor', {
            'itemId': posted['items'][0]['id'], 'quantity': 1})
        self.assertEqual(status, 201, pledge)
        self.assertIsNone(pledge['allocations'][0]['deliveryTime'])
        self.assertEqual(call('GET', path, 'donor')[1]['items'][0]['outstanding'], 1)
        status, updated = call('PATCH', path, 'reporter', {'contact': 'reporter@example.invalid'})
        self.assertEqual(status, 200, updated)
        self.assertNotIn('contactPhone', call('GET', path, 'donor')[1])

    def test_uploaded_request_and_profile_photos(self):
        image = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ZkAAAAASUVORK5CYII=')
        status, upload = call('POST', '/media/photos/upload', 'reporter', {'contentType': 'image/png', 'size': len(image)})
        self.assertEqual(status, 201, upload)
        with urlopen(Request(API + upload['url'], data=image, headers=upload['headers'], method='PUT'), timeout=10) as result:
            self.assertEqual(result.status, 200)
        body = {'beneficiary': 'Someone else', 'description': 'Photo test ' + uuid4().hex,
                'location': LOC, 'requiredBy': when(48), 'contact': 'reporter@example.invalid',
                'items': [{'category': 'Blankets', 'name': 'Blanket', 'quantity': 1}],
                'photoKey': upload['key'], 'photoPublic': True}
        status, posted = call('POST', '/requests', 'reporter', body)
        self.assertEqual(status, 201, posted)
        status, guest = call('GET', '/requests/' + posted['id'])
        self.assertEqual(status, 200, guest)
        with urlopen(API + guest['photoUrl'], timeout=10) as result:
            self.assertEqual(result.read(), image)
        self.assertNotIn('contact', guest)
        self.assertNotIn('photoKey', guest)
        self.assertEqual(call('PATCH', '/profile', 'donor', {'photoKey': upload['key']})[0], 400)
        status, profile = call('PATCH', '/profile', 'reporter', {'photoKey': upload['key']})
        self.assertEqual(status, 200, profile)
        persisted = call('GET', '/profile', 'reporter')[1]
        with urlopen(API + persisted['photoUrl'], timeout=10) as result:
            self.assertEqual(result.read(), image)
        self.assertNotIn('photoKey', persisted)
        self.assertNotIn('photoUrl', call('PATCH', '/profile', 'reporter', {'photoKey': ''})[1])

    def test_request_without_availability_and_unlimited_radius(self):
        city = 'Radius test ' + uuid4().hex[:10]
        location = {**LOC, 'area': city, 'city': city, 'state': 'Rajasthan'}
        data = {'beneficiary': 'Someone else', 'description': 'Need winter supplies',
                'location': location,
                'items': [{'category': 'Blankets', 'name': 'Blanket', 'quantity': 1}]}
        self.assertEqual(call('POST', '/requests', 'reporter', data)[0], 400)
        data['contact'] = 'reporter@example.invalid'
        status, posted = call('POST', '/requests', 'reporter', data)
        self.assertEqual(status, 201, posted)
        self.assertEqual(posted['location']['state'], 'Rajasthan')
        self.assertNotIn('address', posted['location'])
        self.assertIsNone(posted['requiredBy'])
        self.assertIsNone(posted['beneficiaryCount'])
        query = '?' + urlencode({'city': city, 'latitude': 19.08, 'longitude': 72.88})
        self.assertEqual(call('GET', '/requests/nearby' + query + '&radius=5')[1], [])
        status, nearby = call('GET', '/requests/nearby' + query + '&radius=all')
        self.assertEqual(status, 200, nearby)
        self.assertEqual([row['id'] for row in nearby], [posted['id']])
        self.assertGreater(nearby[0]['distance'], 100)
        path = '/requests/' + posted['id']
        status, updated = call('PATCH', path, 'reporter', {'requiredBy': when(24), 'beneficiaryCount': 3,
                                                            'additionalInfo': 'Three blankets would help. Contact reporter@example.invalid.'})
        self.assertEqual(status, 200, updated)
        self.assertEqual(updated['beneficiaryCount'], 3)
        self.assertIn('Three blankets', updated['additionalInfo'])
        self.assertNotIn('reporter@example.invalid', updated['additionalInfo'])
        status, cleared = call('PATCH', path, 'reporter', {'requiredBy': None, 'beneficiaryCount': None})
        self.assertEqual(status, 200, cleared)
        self.assertIsNone(cleared['requiredBy'])
        self.assertIsNone(cleared['beneficiaryCount'])
        status, offered = call('POST', '/offers', 'donor', {'items': [{'category': 'Blankets', 'name': 'Blanket', 'quantity': 1, 'condition': 'New'}],
                                                            'location': location, 'availableFrom': when(96), 'availableUntil': when(144), 'delivery': 'personal', 'contact': 'donor@example.invalid'})
        self.assertEqual(status, 201, offered)
        offer_id = offered['offers'][0]['id']
        status, matches = call('GET', '/offers/' + offer_id + '/matches', 'donor')
        self.assertEqual(status, 200, matches)
        self.assertIn(posted['items'][0]['id'], [match['itemId'] for match in matches])
        status, pledge = call('POST', '/allocations', 'donor', {'itemId': posted['items'][0]['id'], 'offerId': offer_id,
                                                               'quantity': 1, 'deliveryTime': when(120)})
        self.assertEqual(status, 201, pledge)

    def test_p1_grouping_impact_and_volunteer_interest(self):
        city = 'Grouping test ' + uuid4().hex[:10]
        request_body = {'beneficiary': 'Someone else', 'description': 'Local group test',
                        'location': {**LOC, 'city': city}, 'requiredBy': when(48), 'availability': 'Evenings',
                        'contact': 'reporter@example.invalid',
                        'beneficiaryCount': 2, 'items': [{'category': 'Blankets', 'name': 'Blanket', 'quantity': 2}]}
        code, first = call('POST', '/requests', 'reporter', request_body)
        self.assertEqual(code, 201, first)
        second_request = {**request_body, 'description': 'Another local group test',
                          'location': {**request_body['location'], 'latitude': 26.924}}
        code, second = call('POST', '/requests', 'reporter', second_request)
        self.assertEqual(code, 201, second)
        query = '?' + urlencode({'city': city})
        status, _ = call('GET', '/groups' + query, 'donor')
        self.assertEqual(status, 403)
        status, groups = call('GET', '/groups' + query, 'ngo')
        self.assertEqual(status, 200, groups)
        self.assertEqual(len(groups), 1)
        self.assertCountEqual(groups[0]['requestIds'], [first['id'], second['id']])
        self.assertEqual(groups[0]['outstanding'], 4)

        activity = {'title': 'Local collection', 'description': 'Collect winter supplies',
                    'category': 'Blanket distribution', 'location': request_body['location'],
                    'startsAt': when(5), 'endsAt': when(7), 'volunteersRequired': 3,
                    'contact': 'office@example.invalid'}
        self.assertEqual(call('POST', '/opportunities', 'donor', activity)[0], 403)
        status, posted = call('POST', '/opportunities', 'ngo', activity)
        self.assertEqual(status, 201, posted)
        self.assertEqual(call('GET', '/opportunities' + query)[1][0]['id'], posted['id'])
        path = '/opportunities/' + posted['id'] + '/interest'
        for _ in range(2):
            status, result = call('POST', path, 'donor', {'interested': True})
            self.assertEqual((status, result['interestedCount']), (200, 1))
            self.assertTrue(result['interested'])
        status, result = call('GET', '/profile/opportunities/' + posted['id'], 'donor')
        self.assertEqual(status, 200)
        self.assertTrue(result['interested'])
        status, result = call('GET', '/impact' + query + '&period=week')
        self.assertEqual(status, 200)
        self.assertEqual((result['requestsSubmitted'], result['resourcesDistributed'], result['outstanding']), (2, 0, 4))

    def test_organisation_dropoff_and_private_conversation(self):
        _, request = self.create_need()
        item = request['items'][0]
        offer = {'items': [{'category': 'Blankets', 'name': 'Blanket', 'quantity': 3, 'condition': 'New'}],
                 'location': LOC, 'availableFrom': when(-1), 'availableUntil': when(12),
                 'delivery': 'drop_off', 'contact': 'donor@example.invalid'}
        self.assertEqual(call('POST', '/offers', 'donor', offer)[0], 400)
        offer['organisationId'] = 'local-organisation'
        status, offers = call('POST', '/offers', 'donor', offer)
        self.assertEqual(status, 201, offers)
        offer_id = offers['offers'][0]['id']
        donation_chat = '/conversations/offer-' + offer_id
        for state in ('scheduled', 'collected'):
            status, updated = call('PATCH', '/offers/' + offer_id, 'ngo', {'status': state})
            self.assertEqual((status, updated['status']), (200, state))
        self.assertEqual(call('GET', donation_chat, 'reporter')[0], 404)
        self.assertEqual(call('POST', donation_chat, 'donor-two', {'text': 'Private donation'})[0], 404)
        status, thread = call('GET', donation_chat, 'ngo')
        self.assertEqual((status, thread['offerId'], thread['messages']), (200, offer_id, []))
        self.assertEqual(call('POST', donation_chat, 'ngo', {'text': 'Ready to distribute these blankets.'})[0], 200)
        status, thread = call('GET', donation_chat, 'donor')
        self.assertEqual(status, 200)
        self.assertEqual(thread['messages'][0]['text'], 'Ready to distribute these blankets.')
        self.assertFalse(thread['messages'][0]['mine'])
        conversations = call('GET', '/conversations', 'donor')[1]
        self.assertTrue(next(row for row in conversations if row.get('offerId') == offer_id)['unread'])
        self.assertEqual(call('POST', donation_chat + '/read', 'donor', {})[0], 200)
        conversations = call('GET', '/conversations', 'donor')[1]
        self.assertFalse(next(row for row in conversations if row.get('offerId') == offer_id)['unread'])
        self.assertEqual(call('POST', donation_chat, 'donor', {'text': 'Thank you.'})[0], 200)
        self.assertEqual(call('GET', donation_chat, 'ngo')[1]['messages'][-1]['text'], 'Thank you.')
        self.assertNotIn('lastMessage', call('GET', '/offers/' + offer_id, 'ngo')[1])
        status, result = call('POST', '/allocations', 'ngo', {'offerId': offer_id, 'itemId': item['id'],
                                                              'quantity': 2, 'deliveryTime': when(24)})
        self.assertEqual(status, 201, result)
        path = '/conversations/' + result['allocations'][0]['id']
        self.assertEqual(call('GET', path, 'donor-two')[0], 404)
        self.assertEqual(call('POST', path, 'donor', {'text': 'I dropped off two blankets.'})[0], 200)
        status, thread = call('GET', path, 'reporter')
        self.assertEqual(status, 200)
        self.assertEqual(thread['messages'][0]['text'], 'I dropped off two blankets.')
        self.assertFalse(thread['messages'][0]['mine'])

    def create_need(self, quantity=5, area=None):
        data = {'beneficiary': 'Someone else', 'description': f'Test need {uuid4().hex} at {LOC["address"]}',
                'location': {**LOC, 'area': area or LOC['area']}, 'requiredBy': when(48), 'availability': 'Evenings',
                'contact': 'reporter@example.invalid', 'urgent': True,
                'items': [{'category': 'Blankets', 'name': 'Blanket', 'quantity': quantity}]}
        status, request = call('POST', '/requests', 'reporter', data)
        self.assertEqual(status, 201, request)
        return data, request

    def totals(self, request_id, available, reserved, delivered, received=0):
        status, current = call('GET', '/requests/' + request_id)
        self.assertEqual(status, 200, current)
        item = current['items'][0]
        self.assertEqual((item['outstanding'], item['reserved'], item['delivered'], item['received']),
                         (available, reserved, delivered, received))
        self.assertEqual(item['total'], available + reserved + delivered)

    def test_racing_pledges_and_partial_confirmation(self):
        _, request = self.create_need()
        identifier = request['items'][0]['id']
        barrier = Barrier(2)

        def reserve(user):
            barrier.wait(timeout=5)
            return user, call('POST', '/allocations', user, {'itemId': identifier, 'quantity': 4, 'deliveryTime': when(12)})

        with ThreadPoolExecutor(max_workers=2) as executor:
            attempts = dict(executor.map(reserve, ('donor', 'donor-two')))
        winner = next((user for user, (status, _) in attempts.items() if status == 201), None)
        self.assertIsNotNone(winner, attempts)
        loser = 'donor-two' if winner == 'donor' else 'donor'
        self.assertEqual(attempts[loser][0], 409, attempts)
        self.assertEqual(attempts[loser][1]['outstanding'], 1)
        allocation = attempts[winner][1]['allocations'][0]
        path = '/allocations/' + allocation['id']
        self.totals(request['id'], 1, 4, 0)
        self.assertEqual(call('PATCH', path, loser, {'action': 'submit', 'quantity': 2})[0], 404)
        self.assertEqual(call('PATCH', path, winner, {'action': 'submit', 'quantity': 2})[0], 200)
        self.totals(request['id'], 1, 4, 0)
        self.assertEqual(call('PATCH', path, winner, {'action': 'confirm', 'quantity': 2})[0], 409)
        key = uuid4().hex
        self.assertEqual(call('PATCH', path, 'reporter', {'action': 'confirm', 'quantity': 2}, key)[0], 200)
        self.assertEqual(call('PATCH', path, 'reporter', {'action': 'confirm', 'quantity': 2}, key)[0], 200)
        self.assertEqual(call('PATCH', path, 'reporter', {'action': 'confirm', 'quantity': 1}, key)[0], 409)
        self.totals(request['id'], 1, 2, 2)
        self.assertEqual(call('PATCH', path, winner, {'action': 'cancel'})[0], 200)
        self.totals(request['id'], 3, 0, 2)

    def test_duplicate_requests_idempotency_and_privacy(self):
        data, request = self.create_need()
        self.assertNotIn(LOC['address'], request['description'])
        self.assertNotIn('address', request['location'])
        self.assertNotIn('contact', request)
        status, duplicate = call('POST', '/requests', 'reporter', data)
        self.assertEqual(status, 409, duplicate)
        self.assertEqual(duplicate['requestId'], request['id'])
        coordination = '/requests/' + request['id'] + '/coordination'
        self.assertEqual(call('GET', coordination)[0], 401)
        self.assertEqual(call('GET', coordination, 'donor')[0], 403)
        self.assertEqual(call('GET', coordination, 'reporter')[1]['location']['address'], LOC['address'])
        self.assertEqual(call('GET', '/profile/requests', 'donor')[1], [])
        data['description'] += f' Extra {uuid4().hex}'
        key = uuid4().hex
        first = call('POST', '/requests', 'reporter', data, key)
        repeated = call('POST', '/requests', 'reporter', data, key)
        self.assertEqual((first[0], first[1]['id']), (repeated[0], repeated[1]['id']))
        query = urlencode({'latitude': LOC['latitude'], 'longitude': LOC['longitude'], 'radius': 5, 'category': 'Blankets'})
        self.assertIn(first[1]['id'], [row['id'] for row in call('GET', '/requests/nearby?' + query)[1]])
        self.assertEqual(call('POST', '/ai/extract', 'reporter', {'mode': 'request', 'text': 'Two blankets'})[0], 503)

    def test_donation_without_condition_or_collection_window(self):
        city = 'Donation test ' + uuid4().hex[:10]
        location = {**LOC, 'city': city}
        categories = ['Clothes', 'Food', 'Blankets', 'Animal assistance', 'Medical assistance']
        data = {'location': location, 'instructions': 'Please contact me before pickup.', 'contact': 'donor@example.invalid',
                'items': [{'category': category, 'name': category, 'quantity': 2} for category in categories]}
        status, created = call('POST', '/offers', 'donor', data)
        self.assertEqual(status, 201, created)
        self.assertEqual([offer['category'] for offer in created['offers']], categories)
        for offer in created['offers']:
            self.assertIsNone(offer['condition'])
            self.assertIsNone(offer['availableFrom'])
            self.assertIsNone(offer['availableUntil'])
            self.assertIsNone(offer['organisationId'])
            self.assertEqual(offer['delivery'], 'pickup')
            self.assertEqual(offer['instructions'], data['instructions'])
        status, nearby = call('GET', '/offers/nearby?' + urlencode({'city': city, 'radius': 'all'}))
        self.assertEqual(status, 200, nearby)
        self.assertEqual({offer['id'] for offer in nearby}, {offer['id'] for offer in created['offers']})
        status, request = call('POST', '/requests', 'reporter', {
            'beneficiary': 'Someone else', 'description': 'Winter supplies needed', 'location': location,
            'contact': 'reporter@example.invalid', 'requiredBy': when(24),
            'items': [{'category': 'Blankets', 'name': 'Blankets', 'quantity': 2}]})
        self.assertEqual(status, 201, request)
        path = '/offers/' + created['offers'][2]['id']
        status, matches = call('GET', path + '/matches', 'donor')
        self.assertEqual(status, 200, matches)
        self.assertIn(request['items'][0]['id'], [match['itemId'] for match in matches])
        self.assertEqual(call('PATCH', path, 'ngo', {'status': 'scheduled'})[0], 200)

    def test_ngo_can_view_uploaded_donation_photo_before_pickup(self):
        image = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ZkAAAAASUVORK5CYII=')
        status, upload = call('POST', '/media/photos/upload', 'donor', {'contentType': 'image/png', 'size': len(image)})
        self.assertEqual(status, 201)
        with urlopen(Request(API + upload['url'], data=image, headers=upload['headers'], method='PUT'), timeout=10) as result:
            self.assertEqual(result.status, 200)
        data = {'location': LOC, 'contact': 'donor@example.invalid', 'instructions': 'Keep food dry.',
                'items': [{'category': 'Food', 'name': 'Food', 'quantity': 6}]}
        status, created = call('POST', '/offers', 'donor', {**data, 'photoKey': upload['key']})
        self.assertEqual(status, 201)
        path = '/offers/' + created['offers'][0]['id']
        status, offer = call('GET', path, 'ngo')
        self.assertEqual((status, offer['status'], offer['hasPhoto']), (200, 'listed', True))
        self.assertEqual((offer['location']['address'], offer['contact'], offer['instructions']),
                         (LOC['address'], data['contact'], data['instructions']))
        status, photo = call('GET', path + '/photo', 'ngo')
        self.assertEqual(status, 200)
        with urlopen(API + photo['url'], timeout=10) as result:
            self.assertEqual(result.read(), image)
        self.assertEqual(call('GET', path + '/photo', 'donor-two')[0], 403)
        status, no_photo = call('POST', '/offers', 'donor', data)
        self.assertEqual(status, 201)
        self.assertFalse(call('GET', '/offers/' + no_photo['offers'][0]['id'], 'ngo')[1]['hasPhoto'])

    def test_matching_and_ngo_pickup(self):
        _, request = self.create_need(quantity=3)
        data = {'location': LOC, 'availableFrom': when(-1), 'availableUntil': when(24), 'delivery': 'pickup', 'contact': 'donor@example.invalid',
                'items': [{'category': 'Blankets', 'name': 'Blanket', 'condition': 'New', 'quantity': 3}]}
        status, offered = call('POST', '/offers', 'donor', data)
        self.assertEqual(status, 201, offered)
        offer_id = offered['offers'][0]['id']
        path = '/offers/' + offer_id
        status, matches = call('GET', path + '/matches', 'donor')
        self.assertEqual(status, 200, matches)
        self.assertIn(request['id'], [item['requestId'] for item in matches])
        self.assertEqual(call('PATCH', path, 'donor', {'status': 'scheduled'})[0], 403)
        self.assertEqual(call('PATCH', path, 'ngo', {'status': 'scheduled'})[0], 200)
        self.assertEqual(call('PATCH', path, 'ngo', {'status': 'collected'})[0], 200)
        self.assertEqual(call('POST', '/requests/' + request['id'] + '/adopt', 'ngo', {})[0], 200)
        result, pledge = call('POST', '/allocations', 'ngo', {'offerId': offer_id, 'deliveryTime': when(2),
                              'allocations': [{'itemId': request['items'][0]['id'], 'quantity': 3}]})
        self.assertEqual(result, 201, pledge)
        allocation = '/allocations/' + pledge['allocations'][0]['id']
        self.totals(request['id'], 0, 3, 0, 3)
        self.assertEqual(call('PATCH', allocation, 'ngo', {'action': 'submit', 'quantity': 3})[0], 200)
        self.assertEqual(call('PATCH', allocation, 'ngo', {'action': 'confirm'})[0], 409)
        self.assertEqual(call('PATCH', allocation, 'reporter', {'action': 'confirm'})[0], 200)
        self.totals(request['id'], 0, 0, 3)
        self.assertEqual(call('GET', path, 'donor')[1]['status'], 'delivered')

    def test_food_offer_matches_general_food_request(self):
        location = {**LOC, 'city': 'Food matching test ' + uuid4().hex[:10]}
        data = {'beneficiary': 'Someone else', 'description': 'Food request for allocation test',
                'location': location, 'requiredBy': when(24), 'availability': 'Evenings',
                'contact': 'reporter@example.invalid',
                'items': [{'category': 'Food', 'name': 'Food', 'quantity': 6},
                          {'category': 'Food', 'name': 'Rice', 'quantity': 2},
                          {'category': 'Food', 'name': 'Food', 'quantity': 2, 'specifications': 'Vegetarian'}]}
        status, request = call('POST', '/requests', 'reporter', data)
        self.assertEqual(status, 201, request)
        general, specific, dietary = request['items']

        status, offered = call('POST', '/offers', 'donor', {
            'location': location, 'availableFrom': when(-1), 'availableUntil': when(12), 'delivery': 'personal', 'contact': 'donor@example.invalid',
            'items': [{'category': 'Food', 'name': 'Surplus food', 'condition': 'New', 'quantity': 10}],
        })
        self.assertEqual(status, 201, offered)
        offer = '/offers/' + offered['offers'][0]['id']
        status, matches = call('GET', offer + '/matches', 'donor')
        self.assertEqual(status, 200, matches)
        self.assertEqual([(row['itemId'], row['quantity']) for row in matches], [(general['id'], 6)])

        plan = {'offerId': offered['offers'][0]['id'], 'deliveryTime': when(2)}
        for item in (specific, dietary):
            with self.subTest(item=item['id']):
                status, result = call('POST', '/allocations', 'donor', {**plan, 'itemId': item['id'], 'quantity': 1})
                self.assertEqual(status, 409, result)
        status, result = call('POST', '/allocations', 'donor', {**plan, 'itemId': general['id'], 'quantity': 6})
        self.assertEqual(status, 201, result)
        self.assertEqual(result['allocations'][0]['reserved'], 6)
        self.assertEqual(call('GET', offer, 'donor')[1]['available'], 4)

    def test_batch_allocation_rolls_back_when_second_request_cannot_be_reserved(self):
        _, first = self.create_need(quantity=3)
        _, second = self.create_need(quantity=1)
        offer = {'location': LOC, 'availableFrom': when(-1), 'availableUntil': when(24), 'delivery': 'personal', 'contact': 'donor@example.invalid',
                 'items': [{'category': 'Blankets', 'name': 'Blanket', 'condition': 'New', 'quantity': 5}]}
        status, created = call('POST', '/offers', 'donor', offer)
        self.assertEqual(status, 201, created)
        offer_id = created['offers'][0]['id']
        lines = [{'itemId': row['items'][0]['id'], 'quantity': 2} for row in (first, second)]
        data = {'offerId': offer_id, 'deliveryTime': when(2), 'allocations': lines}
        self.assertEqual(call('POST', '/allocations', 'donor', data)[0], 409)
        self.totals(first['id'], 3, 0, 0)
        self.totals(second['id'], 1, 0, 0)
        self.assertEqual(call('GET', '/offers/' + offer_id, 'donor')[1]['available'], 5)
