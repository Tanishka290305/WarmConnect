import json
import unittest
from datetime import datetime, timezone
from decimal import Decimal
from unittest.mock import patch

from backend import ai
from backend.assistant_context import parse_plan, render, retrieve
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

    def need(self, identifier, area, latitude, longitude, items, reporter='someone', city='Jaipur'):
        # DynamoDB returns numbers as Decimal.
        location = {'city': city, 'area': area, 'latitude': Decimal(str(latitude)), 'longitude': Decimal(str(longitude)),
                    'address': 'Private gate 4'}
        rows = [record('request', id=identifier, reporterId=reporter, beneficiary='Someone else', description='Cold night',
                       location=location, contact='98765 43210', itemIds=[item['id'] for item in items], organisationId=None,
                       urgent=False, createdAt=datetime.now(timezone.utc).isoformat())]
        return rows + [record('item', requestId=identifier, received=0, delivered=0, reserved=0, **item) for item in items]

    def ask(self, database, user, request, replies):
        with patch.object(ai, 'store', return_value=database), patch.object(ai, 'converse', side_effect=replies) as model:
            return ai.assistant(request, {'sub': user}), model

    def test_model_cannot_supply_arbitrary_source_links(self):
        plan = {'tools': ['my_donations'], 'category': '', 'place': '', 'about': '', 'help': []}
        answer = {'reply': 'You have 4 confirmed blankets.', 'links': ['999', '/admin', '2', '2']}
        result, _ = self.ask(self.database, 'donor-a', {'text': 'How many blankets did I give?'},
                             [json.dumps(plan), json.dumps(answer)])
        self.assertEqual(result['links'], [{'label': 'My donations', 'path': '/donations/track'}])
        self.assertNotIn('draft', result)

    def test_answer_reads_short_lines_without_coordinates_or_private_details(self):
        database = ReadOnlyFixture(list(self.database.rows.values()) + self.need(
            'need-1', 'Malviya Nagar', 26.85, 75.81, [{'id': 'line-1', 'category': 'Blankets', 'name': 'Blanket', 'total': 2, 'outstanding': 2}]))
        plan = {'tools': ['nearby'], 'category': 'blankets', 'place': '', 'about': '', 'help': []}
        answer = {'reply': 'A blanket request in Malviya Nagar needs 2 blankets.', 'links': ['3', '2'], 'draft': {'items': []}}
        result, model = self.ask(database, 'donor-a', {'text': 'kambal kahan de sakta hoon', 'page': '/ai',
                                                       'location': {'latitude': 26.9, 'longitude': 75.8, 'label': 'C Scheme, Jaipur'}},
                                 [json.dumps(plan), json.dumps(answer)])
        sent = model.call_args_list[1].args[1]
        self.assertIn('Blanket: 2 of 2 still needed · Malviya Nagar, Jaipur', sent)
        self.assertIn('km away', sent)
        self.assertIn('ownLocation: C Scheme, Jaipur', sent)
        for private in ('26.85', '75.81', '26.9', 'Private gate', '98765'):
            self.assertNotIn(private, sent)
        self.assertEqual(result['message'], answer['reply'])
        self.assertEqual(result['links'], [{'label': 'Blanket needed in Malviya Nagar', 'path': '/requests/need-1'},
                                           {'label': 'See all requests for blankets', 'path': '/nearby?category=Blankets'}])

    def test_greetings_skip_the_planning_call_and_plain_text_is_still_shown(self):
        result, model = self.ask(self.database, 'donor-a', {'text': 'Hi!'}, ['Hello! How can I help you today?'])
        self.assertEqual(model.call_count, 1)
        self.assertEqual((result['message'], result['links']), ('Hello! How can I help you today?', []))

    def test_unusable_plan_falls_back_to_keywords(self):
        database = ReadOnlyFixture(list(self.database.rows.values()) + self.need(
            'need-1', 'Malviya Nagar', 26.85, 75.81, [{'id': 'line-1', 'category': 'Blankets', 'name': 'Blanket', 'total': 2, 'outstanding': 2}]))
        result, model = self.ask(database, 'donor-a', {'text': 'i want to donate blankets'},
                                 ['I am not sure', json.dumps({'reply': 'Malviya Nagar needs blankets.'})])
        self.assertIn('Blanket: 2 of 2 still needed', model.call_args_list[1].args[1])
        self.assertEqual(result['links'], [{'label': 'Blanket needed in Malviya Nagar', 'path': '/requests/need-1'}])

    def test_nearest_requests_come_first_from_the_browsing_location(self):
        far = self.need('far', 'Sitapura', 26.78, 75.85, [{'id': 'far-1', 'category': 'Food', 'name': 'Meals', 'total': 5, 'outstanding': 5}])
        near = self.need('near', 'C Scheme', 26.91, 75.80, [{'id': 'near-1', 'category': 'Food', 'name': 'Ration kit', 'total': 3, 'outstanding': 1}])
        database = ReadOnlyFixture(list(self.database.rows.values()) + far + near)
        plan = {'tools': ['nearby'], 'category': 'Food', 'place': '', 'about': '', 'help': []}
        _, _, sources = retrieve(database, {'sub': 'donor-a'}, {'text': 'where can I give food',
                                                               'location': {'latitude': 26.9, 'longitude': 75.8}}, plan)
        requests = [row for row in sources if row['title'] == 'Open request']
        self.assertEqual([row['path'] for row in requests], ['/requests/near', '/requests/far'])
        self.assertIn('Ration kit: 1 of 3 still needed', requests[0]['data'])

    def test_requests_without_a_quantity_get_a_plain_status(self):
        mine = self.need('mine', 'Bani Park', 26.93, 75.79, [{'id': 'mine-1', 'category': 'Blankets', 'name': 'Blanket', 'total': 1,
                                                               'outstanding': 1, 'quantityUnspecified': True}], reporter='donor-a')
        database = ReadOnlyFixture(list(self.database.rows.values()) + mine)
        plan = {'tools': ['my_requests'], 'category': '', 'place': '', 'about': '', 'help': []}
        _, _, sources = retrieve(database, {'sub': 'donor-a'}, {'text': 'status of my request'}, plan)
        line = next(row['data'] for row in sources if row['title'] == 'Your request')
        self.assertTrue(line.startswith('Blanket: still needed · Bani Park, Jaipur'))
        self.assertNotIn(' of ', line)

    def test_plan_drops_unknown_tools_and_organisation_tools_for_individuals(self):
        plan = parse_plan({'tools': ['nearby', 'delete_everything', 'ngo'], 'category': 'quilts', 'place': 'Jaipur',
                           'help': ['offer_help', 'ngo', 'unknown']}, organisation=None)
        self.assertEqual((plan['tools'], plan['category'], plan['place'], plan['help']), (['nearby'], '', 'Jaipur', ['offer_help']))
        self.assertEqual(parse_plan({'tools': ['ngo'], 'category': 'Blankets'}, organisation='org-a')['tools'], ['ngo'])
        self.assertIsNone(parse_plan(['nearby'], organisation=None))

    def test_donor_with_a_typo_sees_matching_open_requests_in_their_city(self):
        rows = [record('profile', id='donor-c', name='Donor', city='Jaipur', saved=[], preferences={})] + self.need(
            'need-1', 'Malviya Nagar', 26.85, 75.81, [{'id': 'line-1', 'category': 'Blankets', 'name': 'Blanket', 'total': 2, 'outstanding': 2}])
        database = ReadOnlyFixture(list(self.database.rows.values()) + rows)
        _, _, sources = retrieve(database, {'sub': 'donor-c'}, {'text': 'i want to donate balnkets', 'page': '/ai'})
        requests = [row for row in sources if row['path'] == '/requests/need-1']
        self.assertEqual(requests[0]['label'], 'Blanket needed in Malviya Nagar')
        summary = next(row for row in sources if row['title'] == 'Open requests')
        self.assertEqual((summary['path'], summary['label']), ('/nearby?category=Blankets', 'See all requests for blankets'))
        self.assertIn('1 open request for Blankets in Jaipur', summary['data'])
        self.assertNotIn('Private', render(sources))

    def test_reply_language_follows_only_the_latest_message(self):
        self.assertEqual(ai.reply_language('What is the status of my requests?'), 'English')
        self.assertTrue(ai.reply_language('khana kahan donate karu').startswith('Hinglish'))
        self.assertTrue(ai.reply_language('mere paas kuch purane sweater hain').startswith('Hinglish'))
        self.assertEqual(ai.reply_language('मुझे कंबल दान करना है'), 'Hindi in Devanagari script')

    def test_plain_reply_with_a_links_line_becomes_buttons_and_named_requests_get_one(self):
        database = ReadOnlyFixture(list(self.database.rows.values()) + self.need(
            'need-1', 'Malviya Nagar', 26.85, 75.81, [{'id': 'line-1', 'category': 'Blankets', 'name': 'Blanket', 'total': 2, 'outstanding': 2}]))
        plan = {'tools': ['nearby'], 'category': 'Blankets', 'place': '', 'about': '', 'help': []}
        result, _ = self.ask(database, 'donor-a', {'text': 'is the malviya nagar blanket request open?'},
                             [json.dumps(plan), 'Yes, the request in Malviya Nagar still needs 2 blankets.\n\nLinks: [2]'])
        self.assertEqual(result['message'], 'Yes, the request in Malviya Nagar still needs 2 blankets.')
        self.assertEqual([link['path'] for link in result['links']], ['/requests/need-1', '/nearby?category=Blankets'])

    def test_data_ids_written_in_the_reply_become_buttons(self):
        database = ReadOnlyFixture(list(self.database.rows.values()) + self.need(
            'need-1', 'Malviya Nagar', 26.85, 75.81, [{'id': 'line-1', 'category': 'Blankets', 'name': 'Blanket', 'total': 2, 'outstanding': 2}]))
        plan = {'tools': ['nearby'], 'category': 'Blankets', 'place': '', 'about': '', 'help': []}
        result, _ = self.ask(database, 'donor-a', {'text': 'kambal kahan du'},
                             [json.dumps(plan), json.dumps({'reply': 'Ek request hai [3], 2 kambal chahiye [2, 3].', 'links': []})])
        self.assertEqual(result['message'], 'Ek request hai, 2 kambal chahiye.')
        self.assertEqual([link['path'] for link in result['links']], ['/requests/need-1', '/nearby?category=Blankets'])
