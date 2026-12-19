import json
import unittest
from unittest.mock import patch

from backend import ai, media
from backend.domain import Problem


class OptionalServices(unittest.TestCase):
    def test_assistant_only_chats_even_when_the_model_returns_a_delivery_draft(self):
        class Empty:
            def get(self, key):
                return None

            def list(self, kind):
                return iter(())

        with patch.object(ai, 'store', return_value=Empty()), patch.object(ai, 'converse', return_value=json.dumps({
            'intent': 'delivery', 'message': 'Open your commitment to mark the delivery.', 'quantity': 2,
            'category': 'Blankets', 'draft': {'items': []},
        })):
            result = ai.assistant({'text': 'Maine do blankets deliver kiye.'}, {'sub': 'local-donor'})
        self.assertEqual(result['message'], 'Open your commitment to mark the delivery.')
        self.assertEqual(set(result), {'message', 'links', 'dataAsOf'})

    def test_media_rejects_cross_account_access_before_calling_s3(self):
        with patch.object(media, 's3') as client, self.assertRaises(Problem) as error:
            media.verify_upload('photos/user-two/' + 'a' * 32 + '.jpg', 'user-one',
                                'photos', media.IMAGE_FORMATS, media.PHOTO_MAX)
        client.assert_not_called()
        self.assertEqual(error.exception.status, 400)

    def test_photo_upload_signs_size_type_and_no_overwrite(self):
        with patch.object(media, 'bucket', return_value='example-test-bucket'), patch.object(media, 's3') as client:
            client.return_value.generate_presigned_url.return_value = 'https://example.invalid'
            result = media.upload({'contentType': 'image/png', 'size': 300}, 'local-reporter', 'photo')
        self.assertTrue(result['key'].startswith('photos/local-reporter/'))
        self.assertEqual(result['headers'], {'If-None-Match': '*', 'Content-Type': 'image/png'})
        self.assertEqual(client.return_value.generate_presigned_url.call_args.kwargs['Params'],
                         {'Bucket': 'example-test-bucket', 'Key': result['key'], 'ContentType': 'image/png',
                          'ContentLength': 300, 'IfNoneMatch': '*'})

    def test_photo_type_is_validated_from_headers(self):
        self.assertTrue(media.matches_photo_content('image/png', bytes.fromhex('89504e470d0a1a0a0000000d')))
        self.assertFalse(media.matches_photo_content('image/png', b'<html>'))
        self.assertFalse(media.matches_photo_content('image/webp', b'RIFF0000WAVE'))
