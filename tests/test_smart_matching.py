"""Smart Matching integration checks. Uses a dedicated DynamoDB Local fixture API."""
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from unittest.mock import patch

from backend.matching import candidates, confirm, semantic, target
from backend.domain import Problem, record
from backend.service import Community
from test_donation_chat import MemoryStore
from test_core_api import call, LOC


class SemanticContract(unittest.TestCase):
    def test_request_owned_by_other_organisation(self):
        store = MemoryStore([record('membership', id='ngo', organisationId='org-a'),
                             record('item', id='line', requestId='request'),
                             record('request', id='request', organisationId='org-b')])
        with self.assertRaises(Problem) as error:
            target(Community(store, {'sub':'ngo'}), 'line')
        self.assertEqual(error.exception.status,403)

    @unittest.skipUnless(os.getenv('WARMCONNECT_TEST_LIVE_AI'), 'Requires configured Bedrock or local Ollama')
    def test_live_semantic_suitability(self):
        request = {'description':'Need warm bedding for homeless people during winter.',
                   'beneficiary':'Someone else','location':{},'contact':''}
        self.assertIn('bedding',semantic(request,{'name':'Warm bedding','category':'Blankets'},
                     [{'id':'bedding','name':'Unused quilts and comforters','category':'Blankets'}]))
        request['description'] = 'Need medicines for a patient.'
        self.assertNotIn('food',semantic(request,{'name':'Medicines','category':'Medical assistance'},
                         [{'id':'food','name':'Food packets','category':'Food'}]))

    @patch('backend.ai.converse')
    def test_semantic_verdict(self, model):
        model.return_value = '{"matches":[{"id":"quilt","fit":0.95,"reason":"Quilts provide winter bedding."}]}'
        fits = semantic({'description':'Warm bedding for winter','contact':'','location':{},'beneficiary':'Someone else'},
                        {'name':'Bedding'}, [{'id':'quilt','name':'Unused quilts and comforters'}])
        self.assertIn('quilt',fits)
        self.assertIn('Unused quilts',str(model.call_args))

    @patch('backend.ai.converse')
    def test_malformed_model_result_is_reported_as_an_error(self, model):
        model.return_value = '{"matches":[{"id":"unknown","fit":0.95,"reason":"A good match."}]}'
        with self.assertRaises(Problem) as error:
            semantic({'description': 'Need meals', 'contact': '', 'location': {}, 'beneficiary': 'Someone else'},
                     {'name': 'Meals'}, [{'id': 'known', 'name': 'Food'}])
        self.assertEqual(error.exception.status, 503)


class FamilyFoodMatching(unittest.TestCase):
    """Exercise the NGO matching path without writing to a shared database."""

    def setUp(self):
        self.store = MemoryStore([record('membership', id='coordinator', organisationId='ngo')])
        self.ngo = Community(self.store, {'sub': 'coordinator'})
        reporter = Community(self.store, {'sub': 'reporter'})
        reporter.weather.enabled = False
        need = reporter.create_request({
            'beneficiary': 'Someone else', 'contact': 'reporter@example.invalid', 'location': LOC,
            'description': 'A family of five needs food urgently for two children and three adults.',
            'items': [{'category': 'Food', 'name': 'Food supplies', 'quantity': 5}],
        }, uuid4().hex)
        self.item = need['items'][0]['id']

    def donate(self, donor, quantity, name='Packed vegetarian meals', delivery='pickup', latitude=26.93):
        offer = Community(self.store, {'sub': donor}).create_offer({
            'contact': 'donor@example.invalid', 'location': {**LOC, 'latitude': latitude},
            'delivery': delivery, 'items': [{'category': 'Food', 'name': name, 'quantity': quantity}],
        }, uuid4().hex)
        return offer['offers'][0]['id']

    @patch('backend.ai.converse')
    def test_excluded_offers_skip_inference(self, model):
        self.donate('reporter', 11)
        self.donate('personal-donor', 10, delivery='personal')
        distant = self.donate('distant-donor', 5, latitude=27.08)
        self.assertEqual(candidates(self.ngo, self.item, {})['offers'], [])
        manual = candidates(self.ngo, self.item, {'mode': 'manual', 'radius': '25'})
        self.assertEqual([offer['id'] for offer in manual['offers']], [distant])
        model.assert_not_called()

    @patch('backend.ai.converse', side_effect=Problem(503, 'Model unavailable'))
    def test_model_failure_preserves_manual_matching(self, model):
        donor_offer = self.donate('donor', 5)
        with self.assertRaises(Problem) as error:
            candidates(self.ngo, self.item, {})
        self.assertEqual(error.exception.status, 503)
        offers = candidates(self.ngo, self.item, {'mode': 'manual'})['offers']
        self.assertEqual([offer['id'] for offer in offers], [donor_offer])
        model.assert_called_once()

    def test_smart_search_includes_nearby_stock_and_reports_distant_offers(self):
        nearby = self.donate('nearby-donor', 2)
        in_range = self.donate('in-range-donor', 3, latitude=27.08)
        self.donate('out-of-range-donor', 5, latitude=27.22)
        strict = candidates(self.ngo, self.item, {'mode': 'manual', 'radius': '5'})
        self.assertEqual([offer['id'] for offer in strict['offers']], [nearby])
        smart = candidates(self.ngo, self.item, {'mode': 'manual', 'radius': 'auto'})
        self.assertEqual([offer['id'] for offer in smart['offers']], [nearby, in_range])
        self.assertEqual(smart['search'], {'radiusKm': 25, 'screened': 2, 'outsideRadius': 1, 'missingLocation': 0})

    @unittest.skipUnless(os.getenv('WARMCONNECT_TEST_LIVE_AI'), 'Requires configured Bedrock or local Ollama')
    def test_live_food_recommendations_and_confirmation(self):
        first = self.donate('donor-one', 2)
        second = self.donate('donor-two', 3, name='Fresh rice and dal meal boxes', latitude=27.08)
        self.donate('pet-supplies', 5, name='Dog food for puppies only')
        offers = candidates(self.ngo, self.item, {'radius': 'auto'})['offers']
        self.assertEqual({offer['id'] for offer in offers}, {first, second}, offers)
        self.assertTrue(all(offer['score'] and offer['reason'] for offer in offers))
        plans = [{'id': offer['id'], 'quantity': offer['available']} for offer in offers]
        result = confirm(self.ngo, self.item, {'mode': 'ai', 'offers': plans}, uuid4().hex)
        self.assertEqual(len(result['ids']), 2)
        item = self.ngo.require('item', self.item)
        self.assertEqual((item['outstanding'], item['reserved'], item['delivered']), (0, 5, 0))
        self.assertEqual(candidates(self.ngo, self.item, {})['offers'], [])


@unittest.skipUnless(os.getenv('WARMCONNECT_TEST_API'), 'Requires a local fixture server')
class SmartMatchingHTTP(unittest.TestCase):
    def test_atomic_multi_offer_reservation(self):
        tag = uuid4().hex
        def resource(name,qty,cat='Blankets'):
            return {'category':cat,'name':name,'quantity':qty}
        location = {**LOC,'area':tag}
        status, need = call('POST','/requests','reporter',{'description':'Warm bedding for winter '+tag,
            'beneficiary':'Someone else','location':location,'contact':'private@example.invalid',
            'items':[resource('Bedding',20)]})
        self.assertEqual(status,201,need)
        path = '/smart-matching/'+need['items'][0]['id']
        plans = []
        for n,cat in [(5,'Blankets'),(5,'Blankets'),(7,'Blankets'),(4,'Food')]:
            _, result = call('POST','/offers','donor',{'location':location,'contact':'donor@example.invalid','items':[resource('Quilt' if cat=='Blankets' else 'Meals',n,cat)]})
            if cat=='Blankets':
                plans.append({'id':result['offers'][0]['id'],'quantity':n})
        self.assertEqual(call('GET',path,'donor')[0],403)
        result = call('GET',path+'?mode=manual&q='+tag,'ngo')[1]['offers']
        self.assertEqual({r['id'] for r in result},{p['id'] for p in plans})
        self.assertTrue(all(r['distance']==0 and 'address' not in r['location'] for r in result))
        body = {'mode':'manual','offers':plans}
        keys = [uuid4().hex for _ in range(2)]
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda key:call('POST',path,'ngo',body,key),keys))
        self.assertEqual(sorted(r[0] for r in results),[200,409])
        win = next(i for i,r in enumerate(results) if r[0]==200)
        self.assertEqual(call('POST',path,'ngo',body,keys[win]),results[win])
        item = call('GET','/requests/'+need['id'],'ngo')[1]['items'][0]
        self.assertEqual((item['reserved'],item['outstanding'],item['delivered']),(17,3,0))
        self.assertEqual(len(results[win][1]['ids']),3)
        self.assertEqual(call('GET',path+'?mode=manual&q='+tag,'ngo')[1]['offers'],[])
