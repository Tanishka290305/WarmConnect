import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from botocore.credentials import Credentials

from backend import voice
from backend.domain import Problem


class VoiceSignatures(unittest.TestCase):
    def test_streaming_signs_the_language_and_region(self):
        database = Mock()
        database.get.return_value = None
        with patch.dict('os.environ', {'WARMCONNECT_VOICE_STREAMING': '1', 'AWS_REGION': 'ap-south-1'}):
            with patch.object(voice.boto3, 'Session') as session:
                session.return_value.get_credentials.return_value = Credentials('test-id', 'test-secret', 'test-session')
                result = voice.session(database, 'test-donor', {'language': 'Hindi + English'})
        url = urlsplit(result['url'])
        params = parse_qs(url.query)
        self.assertEqual(url.netloc, 'transcribestreaming.ap-south-1.amazonaws.com:8443')
        self.assertEqual(params['identify-multiple-languages'], ['true'])
        self.assertEqual(params['language-options'], ['hi-IN,en-IN'])
        self.assertEqual(params['X-Amz-Expires'], ['30'])
        database.write.assert_called_once()

    def test_session_quota_rejects_excess(self):
        database = Mock()
        database.get.return_value = {'endsAt': 200, 'count': voice.MAX_SESSIONS, 'startedAt': 90}
        with self.assertRaises(Problem) as error:
            voice.reserve_session(database, 'test-donor', 100)
        self.assertEqual(error.exception.status, 429)
        database.write.assert_not_called()
