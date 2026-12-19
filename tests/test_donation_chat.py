import unittest
from unittest.mock import patch

from backend.domain import Problem, record
from backend.http import routes
from backend.service import Community


class MemoryStore:
    def __init__(self, rows):
        self.rows = {row['key']: row for row in rows}

    def get(self, key):
        return self.rows.get(key)

    def list(self, kind):
        return (row for row in self.rows.values() if row['kind'] == kind)

    def write(self, changes, checks=()):
        for row, previous in changes:
            self.rows[row['key']] = {**row, 'revision': (previous or {}).get('revision', 0) + 1}


class DonationChatTests(unittest.TestCase):
    def setUp(self):
        details = {'name': 'Blankets', 'category': 'Blankets', 'total': 3, 'available': 3,
                   'donorId': 'donor', 'status': 'collected', 'delivery': 'pickup',
                   'location': {'area': 'City centre', 'city': 'Jaipur', 'latitude': 26.9, 'longitude': 75.8},
                   'contact': 'donor@example.invalid', 'instructions': 'Clean blankets'}
        self.store = MemoryStore([
            record('offer', id='assigned', organisationId='org-a', **details),
            record('offer', id='unassigned', organisationId=None, **details),
            record('membership', id='coordinator', organisationId='org-a'),
            record('membership', id='other-coordinator', organisationId='org-b'),
            record('organisation', id='org-a', name='Jaipur Aid'),
            record('profile', id='donor', name='Anita Sharma', email='donor@example.invalid'),
            record('profile', id='coordinator', name='Dev Kapoor'),
            record('profile', id='reporter', name='Riya Singh'),
        ])
        self.path = '/conversations/offer-assigned'

    def call(self, user, method, path, data=None, token='test-token'):
        service = Community(self.store, {'sub': user})
        return routes(method, path, {}, service, data or {}, token)[1]

    def test_assigned_donation_chat_round_trip(self):
        thread = self.call('coordinator', 'GET', self.path)
        self.assertEqual((thread['offerId'], thread['messages'], thread['canSend']), ('assigned', [], True))
        self.assertEqual((thread['title'], thread['topic']), ('Anita Sharma', 'Donation: Blankets'))
        self.assertEqual(self.call('coordinator', 'GET', '/conversations')[0]['title'], 'Anita Sharma')
        message = {'text': 'Ready for distribution'}
        self.call('coordinator', 'POST', self.path, message)
        self.call('coordinator', 'POST', self.path, message)
        thread = self.call('donor', 'GET', self.path)
        self.assertEqual(len(thread['messages']), 1)
        self.assertFalse(thread['messages'][0]['mine'])
        self.assertEqual(thread['messages'][0]['senderName'], 'Dev Kapoor')
        self.assertEqual(thread['title'], 'Jaipur Aid')
        summary = self.call('donor', 'GET', '/conversations')[0]
        self.assertEqual((summary['title'], summary['topic']), ('Jaipur Aid', 'Donation: Blankets'))
        self.assertTrue(summary['unread'])
        self.call('donor', 'POST', self.path + '/read')
        self.assertFalse(self.call('donor', 'GET', '/conversations')[0]['unread'])
        self.call('donor', 'POST', self.path, {'text': 'Thank you'})
        self.assertEqual(self.call('coordinator', 'GET', self.path)['messages'][-1]['text'], 'Thank you')
        offer = self.call('coordinator', 'GET', '/offers/assigned')
        self.assertEqual(offer['contact'], 'donor@example.invalid')
        self.assertNotIn('lastMessage', offer)
        self.assertNotIn('lastSender', offer)

    def test_allocation_conversations_identify_people_and_coordinator(self):
        location = {'area': 'City centre', 'city': 'Jaipur', 'latitude': 26.9, 'longitude': 75.8}
        rows = [record('request', id='need', reporterId='reporter', organisationId='org-a', location=location),
                record('item', id='food', requestId='need', name='Food', category='Food', total=2, delivered=0, outstanding=1),
                record('allocation', id='pledge', requestId='need', itemId='food', donorId='donor',
                       offerId=None, organisationId=None, reserved=1, pending=0, received=0, status='reserved')]
        self.store.write([(row, None) for row in rows])
        path = '/conversations/pledge'
        for user, title in [('donor', 'Riya Singh · Jaipur Aid'), ('reporter', 'Anita Sharma · Jaipur Aid'),
                            ('coordinator', 'Anita Sharma · Riya Singh')]:
            thread = self.call(user, 'GET', path)
            self.assertEqual((thread['title'], thread['topic']), (title, 'Contribution: Food'))
            summary = next(row for row in self.call(user, 'GET', '/conversations') if row['id'] == 'pledge')
            self.assertEqual((summary['title'], summary['topic']), (title, 'Contribution: Food'))
        self.call('reporter', 'POST', path, {'text': 'Thank you for helping'})
        message = self.call('donor', 'GET', path)['messages'][0]
        self.assertEqual(message['senderName'], 'Riya Singh')
        self.assertNotIn('sender', message)
        self.store.rows['request#need']['organisationId'] = None
        self.assertEqual(self.call('donor', 'GET', path)['title'], 'Riya Singh')
        self.assertEqual(self.call('reporter', 'GET', path)['title'], 'Anita Sharma')

    def test_unnamed_donor_uses_role(self):
        del self.store.rows['profile#donor']
        thread = self.call('coordinator', 'GET', self.path)
        self.assertEqual(thread['title'], 'Donor')
        self.assertEqual(thread['topic'], 'Donation: Blankets')

    def test_chat_requires_donor_or_assigned_organisation(self):
        for user in ('stranger', 'other-coordinator'):
            self.assertEqual(self.call(user, 'GET', '/conversations'), [])
            for method, suffix in (('GET', ''), ('POST', ''), ('POST', '/read')):
                with self.assertRaises(Problem) as error:
                    self.call(user, method, self.path + suffix, {'text': 'Private donation'})
                self.assertEqual(error.exception.status, 404)
        for user in ('donor', 'coordinator'):
            with self.assertRaises(Problem) as error:
                self.call(user, 'GET', '/conversations/offer-unassigned')
            self.assertEqual(error.exception.status, 404)

    def test_chat_lists_and_threads_are_private_after_messages_are_sent(self):
        other = {**self.store.rows['offer#assigned'], 'id': 'other', 'key': 'offer#other',
                 'donorId': 'second-donor', 'organisationId': 'org-b'}
        self.store.write([(other, None)])
        self.call('donor', 'POST', self.path, {'text': 'Private first donation'})
        self.call('second-donor', 'POST', '/conversations/offer-other', {'text': 'Private second donation'})
        for user, own_id, other_id in [('donor', 'offer-assigned', 'offer-other'),
                                       ('coordinator', 'offer-assigned', 'offer-other'),
                                       ('second-donor', 'offer-other', 'offer-assigned'),
                                       ('other-coordinator', 'offer-other', 'offer-assigned')]:
            self.assertEqual([row['id'] for row in self.call(user, 'GET', '/conversations')], [own_id])
            for method, suffix in [('GET', ''), ('POST', ''), ('POST', '/read')]:
                with self.assertRaises(Problem) as error:
                    self.call(user, method, '/conversations/' + other_id + suffix, {'text': 'Unauthorized'})
                self.assertEqual(error.exception.status, 404)
        self.assertEqual(self.call('reporter', 'GET', '/conversations'), [])

    def test_eligible_ngo_can_view_collection_details_and_photo_before_accepting(self):
        offer = self.store.rows['offer#unassigned']
        offer['status'] = 'listed'
        offer['location'] = {**offer['location'], 'address': '123 Collection Street', 'landmark': 'Near the gate'}
        offer['photoKey'] = 'photos/donor/food.jpg'
        path = '/offers/unassigned'
        for user in ('donor', 'coordinator', 'other-coordinator'):
            details = self.call(user, 'GET', path)
            self.assertEqual(details['status'], 'listed')
            self.assertEqual(details['location']['address'], '123 Collection Street')
            self.assertEqual(details['contact'], 'donor@example.invalid')
            self.assertEqual(details['instructions'], 'Clean blankets')
            self.assertTrue(details['hasPhoto'])
            with patch('backend.media.photo_url', return_value='https://example.invalid/food.jpg') as url:
                self.assertEqual(self.call(user, 'GET', path + '/photo')['url'], 'https://example.invalid/food.jpg')
                url.assert_called_once_with(offer['photoKey'])
        self.assertTrue(next(row for row in self.call('coordinator', 'GET', '/offers') if row['id'] == 'unassigned')['hasPhoto'])
        with self.assertRaises(Problem) as error:
            self.call('reporter', 'GET', path + '/photo')
        self.assertEqual(error.exception.status, 403)
        self.call('coordinator', 'PATCH', path, {'status': 'scheduled'})
        with self.assertRaises(Problem) as error:
            self.call('other-coordinator', 'GET', path + '/photo')
        self.assertEqual(error.exception.status, 403)

    def test_unattached_donation_has_no_photo(self):
        details = self.call('coordinator', 'GET', '/offers/assigned')
        self.assertFalse(details['hasPhoto'])
        with self.assertRaises(Problem) as error:
            self.call('coordinator', 'GET', '/offers/assigned/photo')
        self.assertEqual(error.exception.status, 404)

    def test_donor_can_edit_listed_offer_and_must_provide_contact(self):
        location = {'area': 'City centre', 'city': 'Jaipur', 'latitude': 26.9, 'longitude': 75.8}
        data = {'location': location, 'items': [{'category': 'Blankets', 'name': 'Blankets', 'quantity': 4}]}
        with self.assertRaises(Problem) as error:
            self.call('donor', 'POST', '/offers', data)
        self.assertEqual(error.exception.status, 400)
        created = self.call('donor', 'POST', '/offers', {**data, 'contact': '1234567890'})['offers'][0]
        path = '/offers/' + created['id']
        with self.assertRaises(Problem) as error:
            self.call('stranger', 'PATCH', path, {'quantity': 6})
        self.assertEqual(error.exception.status, 403)
        updated = self.call('donor', 'PATCH', path, {'quantity': 6, 'contact': '9876543210'})
        self.assertEqual((updated['total'], updated['available'], updated['contact']), (6, 6, '9876543210'))
        with self.assertRaises(Problem) as error:
            self.call('donor', 'PATCH', path, {'contact': ' '}, token='blank-contact')
        self.assertEqual(error.exception.status, 400)
        self.call('coordinator', 'PATCH', path, {'status': 'scheduled'})
        with self.assertRaises(Problem) as error:
            self.call('donor', 'PATCH', path, {'quantity': 7}, token='quantity-after-scheduling')
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(self.call('donor', 'PATCH', path, {'contact': 'new@example.invalid'}, token='new-contact')['contact'], 'new@example.invalid')
