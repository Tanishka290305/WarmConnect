import unittest
from unittest.mock import patch

from backend.http import core_handler


class CrossOriginPreflight(unittest.TestCase):
    def test_returns_success_without_login_or_database_access(self):
        event = {'rawPath': '/requests', 'requestContext': {'http': {'method': 'OPTIONS'}}}
        with patch('backend.http.store') as database:
            response = core_handler(event, None)
            database.assert_not_called()
        self.assertEqual(response['statusCode'], 204)
        self.assertEqual(response['body'], '')
