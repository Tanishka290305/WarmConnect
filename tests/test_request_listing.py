"""Browse lists only show requests that someone can still help with."""
import unittest
from uuid import uuid4

from backend.domain import record
from backend.http import routes
from backend.insights import grouping
from backend.service import Community
from test_donation_chat import MemoryStore
from test_core_api import LOC


class OpenRequestListing(unittest.TestCase):
    def setUp(self):
        self.store = MemoryStore([record('membership', id='coordinator', organisationId='ngo')])
        self.reporter = self.service('reporter')
        self.full = self.post('Blankets', 2)
        self.partial = self.post('Jackets', 3)
        self.unspecified = self.post('Socks', None)
        donor = self.service('donor')
        donor.create_allocations({'itemId': self.full['items'][0]['id'], 'quantity': 2}, uuid4().hex)
        donor.create_allocations({'itemId': self.partial['items'][0]['id'], 'quantity': 1}, uuid4().hex)

    def service(self, user):
        value = Community(self.store, {'sub': user})
        value.weather.enabled = False
        return value

    def post(self, name, quantity):
        return self.reporter.create_request({
            'beneficiary': 'Someone else', 'contact': 'reporter@example.invalid', 'location': LOC,
            'description': name + ' needed for a family this winter.',
            'items': [{'category': 'Blankets', 'name': name, 'quantity': quantity}],
        }, uuid4().hex)

    def listed(self, user, path, params=None):
        return {row['id'] for row in routes('GET', path, params or {}, self.service(user), {}, '')[1]}

    def test_fully_pledged_requests_leave_every_browse_list(self):
        visible = {self.partial['id'], self.unspecified['id']}
        city = {'city': LOC['city']}
        nearby = {**city, 'latitude': str(LOC['latitude']), 'longitude': str(LOC['longitude']), 'radius': '10'}
        self.assertEqual(self.listed('donor', '/requests/nearby', city), visible)
        self.assertEqual(self.listed('donor', '/requests/nearby', nearby), visible)
        self.assertEqual(self.listed('', '/requests/nearby', city), visible)
        self.assertEqual(self.listed('coordinator', '/requests', {'active': 'true'}), visible)
        self.assertEqual(self.listed('donor', '/requests'), visible)

    def test_reporter_still_tracks_fully_pledged_request(self):
        mine = self.listed('reporter', '/profile/requests', {'radius': 'all'})
        self.assertIn(self.full['id'], mine)
        status = self.service('donor').get_request(self.full['id'])['items'][0]['status']
        self.assertEqual(status, 'fully_pledged')


    def test_request_without_quantity_is_simply_needed_or_done(self):
        item = self.unspecified['items'][0]
        self.assertTrue(item['quantityUnspecified'])
        self.assertEqual((item['total'], item['outstanding'], item['status']), (1, 1, 'open'))
        groups = grouping(self.store, {'city': LOC['city']}, self.reporter.weather)
        self.assertNotIn(self.unspecified['id'], {identifier for group in groups for identifier in group['requestIds']})
        donor = self.service('donor')
        pledge = donor.create_allocations({'itemId': item['id'], 'quantity': 1}, uuid4().hex)['allocations'][0]
        self.assertTrue(pledge['item']['quantityUnspecified'])
        self.assertNotIn(self.unspecified['id'], self.listed('donor', '/requests'))
        donor.update_allocation(pledge['id'], {'action': 'submit', 'quantity': 1}, uuid4().hex)
        self.reporter.update_allocation(pledge['id'], {'action': 'confirm', 'quantity': 1}, uuid4().hex)
        done = self.reporter.get_request(self.unspecified['id'])
        self.assertTrue(done['fulfilled'])
        self.assertEqual(done['items'][0]['status'], 'fulfilled')

    def test_giving_a_quantity_later_clears_the_flag(self):
        item = self.unspecified['items'][0]
        edited = self.reporter.edit_request(self.unspecified['id'], {'itemId': item['id'], 'quantity': 4}, uuid4().hex)
        self.assertFalse(edited['items'][0]['quantityUnspecified'])
        self.assertEqual((edited['items'][0]['total'], edited['items'][0]['outstanding']), (4, 4))


if __name__ == '__main__':
    unittest.main()
