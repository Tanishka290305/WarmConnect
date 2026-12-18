import json
import unittest
from unittest.mock import patch

from backend.ai import handler, parse_extraction
from backend.domain import Problem


class AIExtraction(unittest.TestCase):
    def test_missing_quantity_is_preserved_as_unknown(self):
        answer = {'summary': 'The family needs blankets and winter clothes.',
                  'questions': ['How many jackets are required?'], 'beneficiary': 'Someone else',
                  'locationHint': 'Railway station',
                  'items': [{'category': 'Blankets', 'name': 'Blanket', 'quantity': 5, 'specifications': ''},
                            {'category': 'Clothes', 'name': 'Jacket', 'quantity': None, 'specifications': ''}]}
        fenced = '\n'.join(('\x60\x60\x60json', json.dumps(answer), '\x60\x60\x60'))
        self.assertEqual(parse_extraction(fenced, 'request'), answer)

    def test_rejects_invalid_model_output(self):
        with self.assertRaises(Problem) as problem:
            parse_extraction('{"items":[{"category":"Blankets","name":"Blanket","quantity":-4}]}', 'request')
        self.assertEqual(problem.exception.status, 502)

    def test_uses_only_api_gateway_access_token_claims(self):
        values = {'rawPath': '/ai/extract', 'headers': {'Authorization': 'Bearer local-reporter'},
                  'body': json.dumps({'mode': 'request', 'text': 'Two blankets'})}
        self.assertEqual(handler(values, None)['statusCode'], 401)
        values['requestContext'] = {'authorizer': {'jwt': {'claims': {'sub': 'verified-user', 'token_use': 'id'}}}}
        self.assertEqual(handler(values, None)['statusCode'], 401)
        values['requestContext']['authorizer']['jwt']['claims']['token_use'] = 'access'
        with patch('backend.ai.prepare_extraction', return_value={'items': []}) as extract:
            self.assertEqual(handler(values, None)['statusCode'], 200)
        extract.assert_called_once_with('Two blankets', 'request')
