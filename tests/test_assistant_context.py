import json
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from backend import ai
from backend.assistant_context import retrieve
from backend.domain import record
from backend.storage import json_value


class ReadOnlyFixture:
    def __init__(self, rows):
        self.rows = {row['key']: row for row in rows}

    def get(self, key):
        return self.rows.get(key)

    def list(self, kind):
        return (row for row in self.rows.values() if row['kind'] == kind)


class AssistantContextTests(unittest.TestCase):
    def setUp(self):
        location = {'city': 'Jaipur', 'area': 'Test locality', 'latitude': 26.9, 'longitude': 75.8,
                    'address': 'Private collection address'}
        self.database = ReadOnlyFixture([
            record('organisation', id='org-a', name='Organisation A', city='Jaipur', type='NGO'),
            record('membership', id='ngo-a', organisationId='org-a'),
            record('offer', id='stock-a', donorId='donor-a', organisationId='org-a', category='Blankets',
                   name='A stock', available=3, total=3, status='collected', delivery='pickup',
                   location=location, contact='private@example.invalid', instructions='Private instruction'),
            record('offer', id='stock-b', donorId='donor-b', organisationId='org-b', category='Blankets',
                   name='B private stock', available=17, total=17, status='collected', delivery='pickup',
                   location=location, contact='other@example.invalid', instructions='Other private instruction'),
            record('delivery', requestId='request-a', donorId='donor-a', category='Blankets', quantity=4,
                   createdAt=datetime.now(timezone.utc).isoformat()),
            record('delivery', requestId='request-b', donorId='donor-b', category='Blankets', quantity=37,
                   createdAt=datetime.now(timezone.utc).isoformat()),
        ])

    def sources(self, user, question, page='/ai'):
        _, _, sources = retrieve(self.database, {'sub': user}, {'text': question, 'page': page})
        return sources

    def test_ngo_stock_and_private_offer_scope(self):
        sources = self.sources('ngo-a', 'What stock is available in our NGO?', '/ngo')
        dashboard = next(row['data'] for row in sources if row['title'] == 'Organisation dashboard')
        self.assertEqual(dashboard['availableStockByCategory'], {'Blankets': 3})
        encoded = json.dumps(sources, default=json_value)
        self.assertNotIn('B private stock', encoded)
        self.assertNotIn('Private collection address', encoded)
        self.assertNotIn('private@example.invalid', encoded)

    def test_individual_cannot_gain_ngo_scope_from_page(self):
        sources = self.sources('donor-a', 'Read the NGO stock', '/pickup?offer=stock-b')
        encoded = json.dumps(sources, default=json_value)
        self.assertNotIn('Organisation dashboard', encoded)
        self.assertNotIn('B private stock', encoded)
        self.assertNotIn('/pickup?offer=stock-b', encoded)

    def test_confirmed_donations_use_current_user_only(self):
        sources = self.sources('donor-a', 'How many blankets have I donated this month?')
        history = next(row['data'] for row in sources if row['title'] == 'Your donation history')
        self.assertEqual(history['confirmedThisMonthByCategory'], {'Blankets': 4})
        self.assertEqual(history['confirmedLifetimeByCategory'], {'Blankets': 4})

    def test_model_cannot_supply_arbitrary_source_links(self):
        model = {'intent': 'answer', 'message': 'Your donation is recorded.', 'citations': ['999', '1']}
        source = {'id': '1', 'title': 'Your profile', 'kind': 'live', 'path': '/profile', 'data': {}}
        with patch.object(ai, 'store'), patch.object(ai, 'retrieve', return_value=('Question', [], [source])), \
                patch.object(ai, 'converse', return_value=json.dumps(model)):
            result = ai.assistant({'text': 'Question'}, {'sub': 'donor-a'})
        self.assertEqual(result['sources'], [{'id': '1', 'title': 'Your profile', 'kind': 'live', 'path': '/profile'}])
