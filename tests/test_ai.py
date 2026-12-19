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

    def test_animal_context_overrides_generic_bedding_category(self):
        answer = {'beneficiary': 'Animal', 'urgent': True, 'beneficiaryCount': 3,
                  'requiredBy': '2026-12-20T17:00:00+05:30', 'locationHint': 'Vaishali Nagar, Jaipur',
                  'items': [{'category': 'Blankets', 'name': 'Bedding', 'quantity': 2,
                             'specifications': 'Washable'}]}
        draft = parse_extraction(json.dumps(answer), 'request')
        self.assertEqual(draft['items'], [{**answer['items'][0], 'category': 'Animal assistance'}])
        self.assertEqual((draft['beneficiary'], draft['beneficiaryCount'], draft['urgent']), ('Animal', 3, True))
        self.assertEqual(draft['requiredBy'], '2026-12-20T11:30:00+00:00')
        self.assertEqual(draft['locationHint'], answer['locationHint'])

    def test_invalid_optional_fields_do_not_block_the_draft(self):
        answer = {'beneficiary': 'Someone else', 'urgent': 'unknown', 'beneficiaryCount': -3,
                  'requiredBy': 'tomorrow', 'items': [{'category': 'Blankets', 'name': 'Blanket', 'quantity': None}]}
        draft = parse_extraction(json.dumps(answer), 'request')
        self.assertFalse({'urgent', 'beneficiaryCount', 'requiredBy'} & draft.keys())
        self.assertEqual((draft['items'][0]['category'], draft['items'][0]['quantity']), ('Blankets', None))

    def test_offer_uses_donation_categories_and_preserves_item_details(self):
        answer = {'locationHint': 'Sitapura, Jaipur',
                  'items': [{'category': 'Blankets', 'name': 'Quilts', 'quantity': 2, 'specifications': 'Clean'},
                            {'category': 'Clothes', 'name': 'Jackets', 'quantity': 5, 'specifications': 'Adult sizes'},
                            {'category': 'Animal bedding', 'name': 'Dog beds', 'quantity': None}]}
        draft = parse_extraction(json.dumps(answer), 'offer')
        self.assertEqual(draft['items'][:2], answer['items'][:2])
        self.assertEqual(draft['items'][2], {'category': 'Animal assistance', 'name': 'Dog beds',
                                             'quantity': None, 'specifications': ''})
        self.assertEqual(draft['locationHint'], 'Sitapura, Jaipur')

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
