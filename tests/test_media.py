import json
import unittest
from unittest.mock import patch

from backend import ai, media
from backend.domain import Problem


class OptionalServices(unittest.TestCase):
    def test_assistant_delivery_only_returns_reviewable_data(self):
        with patch.object(ai, 'store'), patch.object(ai, 'retrieve', return_value=('Maine do blankets deliver kiye.', [], [])), patch.object(ai, 'converse', return_value=json.dumps({
            'intent': 'delivery', 'message': 'Review your update.', 'quantity': 2,
            'category': 'Blankets', 'draft': None,
        })):
            result = ai.assistant({'text': 'Maine do blankets deliver kiye.'}, {'sub': 'local-donor'})
        self.assertEqual({key: result[key] for key in ('intent', 'message', 'quantity', 'category', 'draft')},
                         {'intent': 'delivery', 'message': 'Review your update.',
                          'quantity': 2, 'category': 'Blankets', 'draft': None})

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
