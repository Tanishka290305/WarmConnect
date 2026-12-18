import json
import unittest
from unittest.mock import patch

from backend import ai, media
from backend.domain import Problem


class OptionalServices(unittest.TestCase):
    def test_assistant_delivery_only_returns_reviewable_data(self):
        with patch.object(ai, 'converse', return_value=json.dumps({
            'intent': 'delivery', 'message': 'Review your update.', 'quantity': 2,
            'category': 'Blankets', 'draft': None,
        })):
            result = ai.assistant('Maine do blankets deliver kiye.')
        self.assertEqual(result, {'intent': 'delivery', 'message': 'Review your update.',
                                  'quantity': 2, 'category': 'Blankets', 'draft': None})

    def test_media_rejects_cross_account_access_before_calling_s3(self):
        with patch.object(media, 's3') as client, self.assertRaises(Problem) as error:
            media.verify_upload('photos/user-two/' + 'a' * 32 + '.jpg', 'user-one',
                                'photos', media.IMAGE_FORMATS, media.PHOTO_MAX)
        client.assert_not_called()
        self.assertEqual(error.exception.status, 400)

    def test_upload_sets_private_size_limited_policy(self):
        with patch.object(media, 'bucket', return_value='example-test-bucket'), patch.object(media, 's3') as client:
            client.return_value.generate_presigned_post.return_value = {'url': 'https://example.invalid', 'fields': {}}
            result = media.upload({'contentType': 'image/png'}, 'local-reporter', 'photo')
        self.assertTrue(result['key'].startswith('photos/local-reporter/'))
        self.assertIn(['content-length-range', 1, media.PHOTO_MAX],
                      client.return_value.generate_presigned_post.call_args.kwargs['Conditions'])
