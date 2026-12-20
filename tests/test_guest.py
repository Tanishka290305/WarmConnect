import json
import unittest
from unittest.mock import patch

from backend.domain import record
from backend.guest import session_key
from backend.http import core_handler
from test_donation_chat import MemoryStore


class GuestDemoTests(unittest.TestCase):
    def setUp(self):
        self.database = MemoryStore([record('request', id='live-request'), record('membership', id='live-member',
                                                                                  organisationId='live-ngo')])
        config = patch.dict('os.environ', {'WARMCONNECT_GUEST_DEMO': '1', 'WARMCONNECT_WEATHER_ENABLED': '0'})
        database = patch('backend.guest.store', return_value=self.database)
        config.start()
        database.start()
        self.addCleanup(config.stop)
        self.addCleanup(database.stop)

    def call(self, method, path, data=None, token=None):
        result = core_handler({'rawPath': '/guest' + path, 'requestContext': {'http': {'method': method}},
                               'headers': {'authorization': 'Bearer ' + (token or ''), 'idempotency-key': 'guest-test'},
                               'body': json.dumps(data) if data is not None else None}, None)
        return result['statusCode'], json.loads(result['body'])

    def login(self, role):
        status, data = self.call('POST', '/session', {'role': role})
        self.assertEqual(status, 201, data)
        return data['accessToken']

    def test_both_roles_are_preconfigured_and_have_isolated_data(self):
        user, ngo = self.login('user'), self.login('ngo')
        user_profile = self.call('GET', '/profile', token=user)[1]
        ngo_profile = self.call('GET', '/profile', token=ngo)[1]
        self.assertEqual((user_profile['name'], user_profile['city'], user_profile['organisationId']),
                         ('Guest User', 'Jaipur', None))
        self.assertEqual((ngo_profile['name'], ngo_profile['organisationId']), ('Guest NGO', 'demo-winter-aid'))
        self.assertEqual(self.call('GET', '/offers', token=user)[0], 403)
        self.assertEqual(len(self.call('GET', '/offers', token=ngo)[1]), 2)
        requests = self.call('GET', '/requests', token=user)[1]
        self.assertEqual(len(requests), 2)
        self.assertEqual(self.call('GET', '/requests/' + requests[0]['id'], token=ngo)[0], 404)
        self.assertEqual(self.call('GET', '/requests/live-request', token=user)[0], 404)
        self.assertEqual([row['id'] for row in self.database.list('request')], ['live-request'])
        self.assertEqual(self.call('GET', '/profile', token=user)[0], 200)
        self.assertEqual(self.call('PATCH', '/profile', {'name': 'New name'}, token=user)[0], 200)
        self.assertEqual(self.call('GET', '/profile', token=ngo)[1]['name'], 'Guest NGO')
        self.assertTrue(all('demoExpiresAt' in row for key, row in self.database.rows.items() if key.startswith('guest#')))

    def test_requires_a_valid_unexpired_guest_token(self):
        self.assertEqual(self.call('GET', '/profile')[0], 401)
        self.assertEqual(self.call('GET', '/profile', token='local-ngo')[0], 401)
        self.assertEqual(self.call('POST', '/session', {'role': 'admin'})[0], 400)
        token = self.login('ngo')
        self.database.get(session_key(token))['demoExpiresAt'] = 0
        self.assertEqual(self.call('GET', '/profile', token=token)[0], 401)

    def test_guest_mode_can_be_disabled(self):
        with patch.dict('os.environ', {'WARMCONNECT_GUEST_DEMO': '0'}):
            self.assertEqual(self.call('POST', '/session', {'role': 'user'})[0], 404)

    def test_guest_ai_uses_the_guest_dataset(self):
        token = self.login('user')
        with patch('backend.ai.handle_ai', return_value={'statusCode': 200, 'body': '{}'}) as ai:
            self.assertEqual(self.call('POST', '/ai/assistant', {'message': 'Hello'}, token=token)[0], 200)
        scoped = ai.call_args.kwargs['database']
        self.assertIsNone(scoped.get('request#live-request'))
        self.assertEqual(len(list(scoped.list('request'))), 2)
