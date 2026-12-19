"""Smart Matching integration checks. Uses a dedicated DynamoDB Local fixture API."""
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from unittest.mock import patch

from backend.matching import semantic, target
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
