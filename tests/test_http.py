import json
import unittest
from unittest.mock import patch

from backend.http import core_handler


class ReversePlaces(unittest.TestCase):
    @patch('backend.places.lookup')
    @patch('backend.http.store')
    def test_current_position_resolves_to_an_indian_address_without_database_access(self, store, lookup):
        address = {'Country': {'Code3': 'IND'}, 'Locality': 'Jaipur', 'Region': {'Name': 'Rajasthan'},
                   'SubDistrict': 'Sitapura'}
        lookup.return_value = {'ResultItems': [
            {'PlaceType': 'PointOfInterest', 'Address': {**address, 'Label': 'Nearby business'},
             'Position': [75.83001, 26.78]},
            {'PlaceType': 'Street', 'Address': {**address, 'Label': 'Faraway road'},
             'Position': [75.84, 26.78]},
            {'PlaceType': 'Street', 'Address': {**address, 'Label': 'Tonk Road, Sitapura, Jaipur'},
             'Position': [75.8302, 26.78]},
        ]}
        event = {'rawPath': '/places/reverse', 'requestContext': {'http': {'method': 'POST'}},
                 'body': json.dumps({'latitude': 26.78, 'longitude': 75.83})}
        result = core_handler(event, None)
        self.assertEqual(result['statusCode'], 200)
        place = json.loads(result['body'])
        self.assertEqual((place['city'], place['address']), ('Jaipur', 'Tonk Road, Sitapura, Jaipur'))
        self.assertEqual((place['longitude'], place['latitude']), (75.83, 26.78))
        lookup.assert_called_once_with('reverse_geocode', QueryPosition=[75.83, 26.78],
                                       QueryRadius=150, MaxResults=5,
                                       Filter={'IncludePlaceTypes': ['PointAddress', 'InterpolatedAddress', 'Street']},
                                       IntendedUse='Storage')
        store.assert_not_called()

    @patch('backend.places.lookup', return_value={'ResultItems': []})
    def test_no_close_address_offers_search_fallback(self, _lookup):
        event = {'rawPath': '/places/reverse', 'requestContext': {'http': {'method': 'POST'}},
                 'body': json.dumps({'latitude': 26.78, 'longitude': 75.83})}
        result = core_handler(event, None)
        self.assertEqual(result['statusCode'], 422)
        self.assertIn('Search for an area or landmark', json.loads(result['body'])['message'])


class CrossOriginPreflight(unittest.TestCase):
    def test_returns_success_without_login_or_database_access(self):
        event = {'rawPath': '/requests', 'requestContext': {'http': {'method': 'OPTIONS'}}}
        with patch('backend.http.store') as database:
            response = core_handler(event, None)
            database.assert_not_called()
        self.assertEqual(response['statusCode'], 204)
        self.assertEqual(response['body'], '')


class NativeSignInProfile(unittest.TestCase):
    """Access tokens from the Welcome card carry the user-admin scope and read attributes through GetUser."""

    user = {'sub': 'user-1', 'scope': 'aws.cognito.signin.user.admin'}
    headers = {'authorization': 'Bearer native-token'}

    def attributes(self, **values):
        return {'UserAttributes': [{'Name': name, 'Value': value} for name, value in values.items()]}

    def test_reads_verified_email_with_the_access_token(self):
        from backend.http import profile_attributes
        with patch('backend.http.cognito_client') as client:
            client.return_value.get_user.return_value = self.attributes(
                sub='user-1', email='person@example.test', email_verified='true', name='Asha')
            updated = profile_attributes(self.user, self.headers)
        client.return_value.get_user.assert_called_once_with(AccessToken='native-token')
        self.assertEqual(updated['email'], 'person@example.test')
        self.assertEqual(updated['name'], 'Asha')

    def test_ignores_unverified_email_and_other_users(self):
        from backend.http import profile_attributes
        with patch('backend.http.cognito_client') as client:
            client.return_value.get_user.return_value = self.attributes(
                sub='user-1', email='person@example.test', email_verified='false')
            self.assertNotIn('email', profile_attributes(self.user, self.headers))
            client.return_value.get_user.return_value = self.attributes(
                sub='someone-else', email='other@example.test', email_verified='true')
            self.assertEqual(profile_attributes(self.user, self.headers), self.user)

    def test_keeps_the_signed_in_user_when_cognito_rejects_the_token(self):
        from botocore.exceptions import ClientError
        from backend.http import profile_attributes
        failure = ClientError({'Error': {'Code': 'NotAuthorizedException', 'Message': 'revoked'}}, 'GetUser')
        with patch('backend.http.cognito_client') as client:
            client.return_value.get_user.side_effect = failure
            self.assertEqual(profile_attributes(self.user, self.headers), self.user)

    def test_hosted_login_tokens_still_use_userinfo(self):
        from backend.http import profile_attributes
        hosted = {'sub': 'user-1', 'scope': 'openid email profile'}
        with patch('backend.http.cognito_client') as client, \
                patch.dict('os.environ', {'WARMCONNECT_COGNITO_USERINFO_URL': ''}):
            self.assertEqual(profile_attributes(hosted, self.headers), hosted)
        client.assert_not_called()
