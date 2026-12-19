"""Role-aware retrieval from the application guide and current DynamoDB records."""
import json
import re
from collections import Counter
from difflib import get_close_matches
from functools import lru_cache
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlsplit

from . import messages, opportunities
from .assistant_knowledge import NGO_TOPICS, PAGES
from .domain import CATEGORIES, Problem, public_description, text
from .service import Community
from .storage import json_value
from .weather import INDIA


def words(value):
    # Unicode letters plus combining marks keep Hindi words intact. English plurals also match
    # their singular, so "blankets" finds guides and records that say "blanket".
    tokens = set(re.findall(r'[^\W_]+(?:[\u0900-\u097f]+)?', value.casefold()))
    return tokens | {token[:-1] for token in tokens if token.isascii() and len(token) > 3 and token.endswith('s')}


@lru_cache(maxsize=1)
def vocabulary():
    known = set()
    for page in PAGES:
        known |= words(page[3])
    for name in CATEGORIES:
        known |= words(name)
    return sorted(token for token in known if token.isascii() and len(token) > 3)


def question_words(value):
    # Tolerate small typos such as "balnkets" by adding the closest known keyword.
    tokens = words(value)
    known = set(vocabulary())
    for token in list(tokens):
        if token.isascii() and len(token) >= 5 and token not in known:
            tokens.update(words(' '.join(get_close_matches(token, vocabulary(), n=1, cutoff=0.8))))
    return tokens


def request_label(row):
    names = ', '.join(item['name'] for item in row['items'][:3])
    area = (row.get('location') or {}).get('area') or (row.get('location') or {}).get('city', '')
    return (names + ' needed in ' + area) if area else names + ' needed'


def compact(value, fields):
    return {key: value[key] for key in fields.split() if key in value}


def locality(row):
    return compact(row.get('location') or {}, 'area city state')


def request_summary(row):
    return {**compact(row, 'beneficiary priority urgent fulfilled requiredBy mine organisationId distance'),
            'location': locality(row), 'description': row.get('description', '')[:300],
            'items': [compact(item, 'name category status quantityUnspecified') if item.get('quantityUnspecified')
                      else compact(item, 'name category total outstanding reserved delivered status')
                      for item in row['items']]}


def offer_summary(row):
    return {**compact(row, 'name category total available status delivery condition availableFrom availableUntil'),
            'location': locality(row)}


def allocation_summary(row):
    return {**compact(row, 'quantity reserved delivered pending received status deliveryTime mine reporter coordinator canSubmit canConfirm canReceive'),
            'item': compact(row.get('item') or {}, 'name category'), 'location': locality(row)}


def opportunity_summary(row):
    return {**compact(row, 'title organisationName category startsAt endsAt volunteersRequired interestedCount interested status'),
            'location': locality(row), 'description': public_description(row.get('description', '')[:300],
                (row.get('contact'), (row.get('location') or {}).get('address'))),
            'requirements': public_description(row.get('requirements', '')[:250], (row.get('contact'),))}


def page_context(raw):
    if not isinstance(raw, str) or len(raw) > 500 or not raw.startswith('/') or raw.startswith('//'):
        return '', {}
    try:
        url = urlsplit(raw)
    except ValueError:
        return '', {}
    if url.netloc or url.scheme:
        return '', {}
    allowed = {'offer', 'allocation', 'category', 'priority', 'beneficiary', 'outstanding',
               'city', 'period', 'radius', 'latitude', 'longitude', 'from', 'until', 'tab', 'selected'}
    params = {key: values[0][:100] for key, values in parse_qs(url.query).items() if key in allowed and values}
    return url.path.rstrip('/') or '/home', params


def history_context(data):
    history = data.get('history', [])
    if not isinstance(history, list) or len(history) > 6:
        raise Problem(400, 'Send up to six previous questions.')
    turns = []
    for turn in history:
        if not isinstance(turn, dict):
            raise Problem(400, 'Previous conversation entries must be objects.')
        turns.append({'question': text(turn, 'question', 1000),
                      'answer': text(turn, 'answer', 1200, required=False)})
    return turns


class Retrieval:
    def __init__(self, database, user, question, page='', history=()):
        self.service = Community(database, user, include_photo_urls=False)
        # The assistant's IAM role is read-only. Use existing cached forecasts;
        # the core application refreshes those forecasts on its normal routes.
        self.service.weather.enabled = False
        self.user = self.service.user_id()
        self.org = self.service.organisation_for_user()
        self.profile = database.get('profile#' + self.user) or self.service.profile_record(self.user)
        self.question = question
        self.history = history
        self.path, self.params = page_context(page)
        self.sources = []
        self.token_set = question_words(question)
        self.selected = set()

    def add(self, title, path, data, kind='live', label=None):
        # IDs, URLs and button labels are generated by the backend, never taken from model output.
        self.sources.append({'id': str(len(self.sources) + 1), 'title': title, 'label': label or title,
                             'path': path, 'kind': kind, 'data': data})

    def rows(self, rows, summarize, title, path, limit=5, label=None):
        ranked = sorted(rows, key=lambda row: -len(self.token_set & words(
            json.dumps(summarize(row), ensure_ascii=False, default=json_value))))
        for row in ranked[:limit]:
            self.add(title, path(row) if callable(path) else path, summarize(row), label=label(row) if label else None)

    def guide(self):
        accessible = [page for page in PAGES if (page[0] not in NGO_TOPICS or self.org)
                      and (not self.org or page[1] != '/commitment')]
        current = [page for page in accessible if page[1] == self.path]
        if self.path.startswith(('/requests/', '/pledge/')):
            current = [page for page in accessible if page[1] == ('/ngo/requests' if self.org else '/nearby')]
        elif self.path.startswith('/chats/'):
            current = [page for page in accessible if page[1] == '/chats']
        elif self.path.startswith('/opportunities/') and self.path != '/opportunities/new':
            current = [page for page in accessible if page[1] == '/opportunities']
        query = self.token_set
        scores = [(len(query & words(page[3])), page) for page in accessible]
        if max((score for score, _ in scores), default=0) <= 1 and self.history:
            query = query | words(self.history[-1]['question'])
            scores = [(len(query & words(page[3])), page) for page in accessible]
            self.token_set = query
        ranked = sorted(scores, key=lambda entry: -entry[0])
        # Keep the page and the most relevant distinct workflows. Generic help is
        # available for queries that do not match a specific topic.
        chosen = list(current)
        for score, page in ranked:
            if score and page not in chosen and page[0] not in {item[0] for item in chosen}:
                chosen.append(page)
            if len(chosen) >= 5:
                break
        if not chosen:
            chosen = [accessible[0], accessible[1], accessible[-1]]
        self.selected = {page[0] for page in chosen}
        for _, path, title, _, guide in chosen:
            self.add(title, path, guide, 'guide')

    def profile_context(self):
        profile = compact(self.profile, 'name city state preferences')
        profile.update({'role': 'organisation member' if self.org else 'individual',
                        'savedRequestCount': len(self.profile.get('saved', []))})
        if self.org:
            organisation = self.service.require('organisation', self.org)
            profile['organisation'] = compact(organisation, 'name city type')
        self.add('Your profile', '/profile', profile)
        if self.selected & {'profile', 'settings'}:
            for identifier in self.profile.get('saved', [])[:5]:
                row = self.service.store.get('request#' + identifier)
                if row:
                    view = self.service.request_view(row)
                    self.add('Saved request', '/requests/' + identifier, request_summary(view))

    def selected_record(self):
        match = re.fullmatch(r'/(requests|pledge|chats|opportunities)/([a-zA-Z0-9_-]{1,64})(?:/coordination)?', self.path)
        if self.path in {'/map', '/nearby'} and re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', self.params.get('selected', '')):
            selected = self.params['selected']
            if self.service.store.get('request#' + selected):
                match = re.fullmatch(r'/(requests)/([a-zA-Z0-9_-]{1,64})', '/requests/' + selected)
            elif self.service.store.get('opportunity#' + selected):
                match = re.fullmatch(r'/(opportunities)/([a-zA-Z0-9_-]{1,64})', '/opportunities/' + selected)
        try:
            if match:
                kind, identifier = match.groups()
                if kind in {'requests', 'pledge'}:
                    row = self.service.request_view(self.service.require('request', identifier))
                    view = request_summary(row)
                    forecast = self.service.weather.read(row['location'])
                    if forecast:
                        view['weather'] = compact(forecast, 'temperature forecastMinimum windSpeed rainfall cachedAt stale')
                    self.add('Current request', '/requests/' + identifier, view)
                elif kind == 'chats':
                    row = messages.thread(self.service, identifier)
                    # Conversation access is checked before messages are returned.
                    self.add('Current conversation', '/chats/' + identifier,
                             {'title': row['title'], 'topic': row['topic'], 'messages': [
                                 {'mine': item['mine'], 'text': public_description(item['text'][:300], ())}
                                 for item in row['messages'][-5:]]})
                elif identifier != 'new':
                    row = opportunities.view(self.service, self.service.require('opportunity', identifier), self.user)
                    self.add('Current activity', self.path, opportunity_summary(row))
            if self.path in {'/pickup', '/distribution', '/donations/track'} and self.params.get('offer'):
                identifier = self.params['offer']
                if not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', identifier):
                    return
                if self.path == '/pickup':
                    self.service.org_id()
                row = self.service.view_offer(identifier)
                self.add('Selected donation', self.path + '?offer=' + identifier, offer_summary(row))
                if self.path == '/distribution' and not self.org:
                    matches = self.service.matches(identifier)
                    self.add('Distribution matches', self.path + '?offer=' + identifier,
                             {'returnedMatches': len(matches), 'resultsMayBeLimited': len(matches) == 100})
                    self.rows(matches, lambda row: compact(row, 'name category area outstanding quantity distance reasons'),
                              'Matching request', lambda row: '/requests/' + row['requestId'])
            if self.path in {'/commitment', '/confirm', '/ai/update'} and self.params.get('allocation'):
                identifier = self.params['allocation']
                if not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', identifier):
                    return
                row = self.service.get_allocation(identifier)
                path = '/requests/' + row['requestId'] if self.org else '/commitment?allocation=' + identifier
                self.add('Selected contribution', path, allocation_summary(row))
        except Problem as exc:
            if exc.status not in {403, 404}:
                raise
            self.add('Selected record', '/home', 'This record is unavailable to your account.')

    def needs(self):
        service = self.service
        query = {'radius': 'all', 'open': 'true'}
        if self.path in {'/nearby', '/map', '/volunteer'}:
            query.update({key: value for key, value in self.params.items()
                          if key in {'radius', 'latitude', 'longitude', 'category', 'priority', 'beneficiary', 'outstanding', 'city'}})
        elif self.profile.get('city'):
            # Start with the person's own city; widen to everywhere only if nothing is open there.
            query['city'] = self.profile['city']
        if 'category' not in query:
            category = next((name for name in sorted(CATEGORIES) if words(name) <= self.token_set), None)
            if category:
                query['category'] = category
        if self.token_set & words('urgent pending outstanding unfulfilled जरूरत'):
            query['outstanding'] = 'true'
        rows = service.requests(query)
        if not rows and 'city' in query and self.path not in {'/nearby', '/map', '/volunteer'}:
            query.pop('city')
            rows = service.requests(query)
        browse = '/nearby' + ('?category=' + query['category'].replace(' ', '%20') if query.get('category') else '')
        self.add('Nearby requests summary', browse,
                 {'filters': compact(query, 'city category priority beneficiary outstanding radius'),
                  'returnedRequests': len(rows), 'resultsMayBeLimited': len(rows) == 150,
                  'outstandingByCategory': dict(self.item_totals(rows))},
                 label='See all requests' + (' for ' + query['category'].lower() if query.get('category') else '')
                       + (' in ' + query['city'] if query.get('city') else ''))
        self.rows(rows, request_summary, 'Community request', lambda row: '/requests/' + row['id'], label=request_label)
        if self.path == '/map' or self.token_set & words('weather forecast temperature cold मौसम ठंड'):
            for row in rows[:3]:
                forecast = service.weather.read(row['location'])
                if forecast:
                    self.add('Cached local forecast', '/requests/' + row['id'],
                             {'location': locality(row), **compact(forecast, 'temperature forecastMinimum windSpeed rainfall cachedAt stale')})
        if self.path == '/map':
            offers = service.nearby_offers(query)
            self.rows(offers, offer_summary, 'Public map offer', '/map')
            self.rows(service.organisations(), lambda row: compact(row, 'name city type'), 'Community organisation', '/map')

    @staticmethod
    def item_totals(rows):
        result = Counter()
        for row in rows:
            for item in row['items']:
                if not item.get('quantityUnspecified'):
                    result[item['category']] += item['outstanding']
        return result

    def own_requests(self):
        rows = self.service.requests({'mine': 'true', 'radius': 'all'})
        self.add('Your requests summary', '/my-requests',
                 {'returnedRequests': len(rows), 'fulfilled': sum(row['fulfilled'] for row in rows),
                  'resultsMayBeLimited': len(rows) == 150, 'outstandingByCategory': dict(self.item_totals(rows))})
        self.rows(rows, request_summary, 'Your request', lambda row: '/requests/' + row['id'],
                  label=lambda row: 'Your request: ' + request_label(row))

    def donations(self):
        rows = self.service.offers({'mine': 'true'})
        totals = Counter()
        month = Counter()
        monthly = {}
        now = datetime.now(INDIA)
        for delivery in self.service.store.list('delivery'):
            if delivery.get('donorId') != self.user:
                continue
            totals[delivery['category']] += delivery['quantity']
            date = datetime.fromisoformat(delivery['createdAt']).astimezone(INDIA)
            monthly.setdefault(date.strftime('%Y-%m'), Counter())[delivery['category']] += delivery['quantity']
            if (date.year, date.month) == (now.year, now.month):
                month[delivery['category']] += delivery['quantity']
        self.add('Your donation history', '/donations/track',
                 {'listedOffersReturned': len(rows), 'resultsMayBeLimited': len(rows) == 150,
                  'confirmedLifetimeByCategory': dict(totals), 'confirmedThisMonthByCategory': dict(month),
                  'confirmedByRecentMonth': {key: dict(monthly[key]) for key in sorted(monthly, reverse=True)[:12]},
                  'month': now.strftime('%Y-%m'), 'confirmedResources': sum(totals.values()),
                  'rewardPoints': sum(totals.values()) * 10,
                  'certificateAvailable': bool(totals), 'confirmedBlankets': totals['Blankets']})
        self.rows(rows, offer_summary, 'Your listed donation', '/donations/track')

    def allocations(self):
        rows = self.service.allocations({})
        self.add('Request assignments' if self.org else 'Your commitments', '/ngo/requests' if self.org else '/commitment',
                 {'returnedCommitments': len(rows), 'resultsMayBeLimited': len(rows) == 150,
                  'pendingConfirmations': sum(bool(row['canConfirm']) for row in rows),
                  'readyToSubmit': sum(bool(row['canSubmit']) for row in rows),
                  'readyToReceive': sum(bool(row['canReceive']) for row in rows)})
        self.rows(rows, allocation_summary, 'Your contribution', lambda row: '/requests/' + row['requestId']
                  if self.org else '/commitment?allocation=' + row['id'])

    def activities(self):
        query = {key: value for key, value in self.params.items() if key in {'city', 'category', 'from', 'until'}} if self.path == '/opportunities' else {}
        rows = opportunities.discover(self.service, query, personalised=True)
        self.add('Volunteer activities', '/opportunities',
                 {'openActivitiesReturned': len(rows), 'interestedAmongResults': sum(row['interested'] for row in rows),
                  'resultsMayBeLimited': len(rows) == 150})
        self.rows(rows, opportunity_summary, 'Volunteer activity', lambda row: '/opportunities/' + row['id'],
                  label=lambda row: row['title'])
        interests = {row['opportunityId'] for row in self.service.store.list('interest')
                     if row['userId'] == self.user and row['active']}
        my_activities = [opportunities.view(self.service, row, self.user)
                         for row in self.service.store.list('opportunity') if row['id'] in interests]
        self.add('Your volunteering interests', '/opportunities', {'interestedActivities': len(my_activities)})
        self.rows(my_activities, opportunity_summary, 'Your activity', lambda row: '/opportunities/' + row['id'], 4)

    def conversations(self):
        rows = messages.list_conversations(self.service)
        self.add('Your messages', '/chats', {'unreadConversations': sum(row['unread'] for row in rows),
                                           'returnedConversations': len(rows)})
        self.rows(rows, lambda row: {**compact(row, 'title topic unread updatedAt'),
                                    'lastMessage': public_description((row.get('lastMessage') or '')[:180], ())},
                  'Your conversation', lambda row: '/chats/' + row['id'])

    def organisation(self):
        if not self.org:
            return
        offers = self.service.offers({})
        stock = [row for row in offers if row['organisationId'] == self.org and row['status'] == 'collected']
        pickups = [row for row in offers if row['delivery'] != 'personal' and row['status'] not in {'collected', 'delivered'}]
        inventory = Counter()
        for row in stock:
            inventory[row['category']] += row['available']
        requests = [row for row in self.service.requests({'radius': 'all'}) if row['organisationId'] == self.org]
        activities = [row for row in self.service.store.list('opportunity') if row['organisationId'] == self.org]
        self.add('Organisation dashboard', '/ngo', {
            'availableStockByCategory': dict(inventory), 'pickupOffersReturned': len(pickups),
            'assignedRequestsReturned': len(requests), 'assignedUnfulfilled': sum(not row['fulfilled'] for row in requests),
            'assignedOutstandingByCategory': dict(self.item_totals(requests)), 'publishedActivities': len(activities),
            'resultsMayBeLimited': True})
        self.rows(stock, offer_summary, 'Organisation stock', lambda row: '/distribution?offer=' + row['id'], 3)
        self.rows(pickups, offer_summary, 'Available collection', lambda row: '/pickup?offer=' + row['id'], 3)
        self.rows(requests, request_summary, 'Assigned request', lambda row: '/requests/' + row['id'], 3)
        self.rows(activities, opportunity_summary, 'Organisation activity', lambda row: '/opportunities/' + row['id'], 3)
        groups = self.service.groups({})
        self.rows(groups, lambda row: compact(row, 'category area city outstanding requestCount forecastMinimum'),
                  'Grouped demand', '/ngo/requests', 3)

    def retrieve(self):
        self.guide()
        self.profile_context()
        self.selected_record()
        topics = self.selected
        # Donors also see open requests, so "I want to donate blankets" can point at real needs.
        if topics & {'nearby', 'home', 'request_help', 'offer_help'}:
            self.needs()
        if topics & {'requests', 'profile'}:
            self.own_requests()
        if topics & {'offers', 'rewards', 'offer_help', 'profile', 'notifications'}:
            self.donations()
        if topics & {'allocations', 'ngo', 'notifications', 'profile'}:
            self.allocations()
        if topics & {'opportunities', 'profile'} or self.path == '/map':
            self.activities()
        if topics & {'messages', 'notifications'}:
            self.conversations()
        if 'impact' in topics or 'home' in topics:
            query = {key: value for key, value in self.params.items() if key in {'period', 'city'}} if self.path == '/impact' else {}
            self.add('Community impact', '/impact', self.service.impact(query))
        if 'organisations' in topics:
            self.rows(self.service.organisations(), lambda row: compact(row, 'name type city'), 'Community organisation', '/opportunities')
        if 'ngo' in topics or (self.org and self.path == '/map'):
            self.organisation()
        # Bound model input and favour summaries plus relevant records.
        guides = [row for row in self.sources if row['kind'] == 'guide']
        live = [row for row in self.sources if row['kind'] == 'live']
        summaries = [row for row in live if not isinstance(row['data'], dict) or row['title'] in {
            'Your profile', 'Nearby requests summary', 'Your requests summary', 'Your donation history',
            'Your commitments', 'Volunteer activities', 'Your volunteering interests', 'Your messages',
            'Community impact', 'Organisation dashboard', 'Distribution matches'
        } or row['title'].startswith(('Selected', 'Current'))]
        result = []
        size = 0
        for row in guides + summaries + [row for row in live if row not in summaries]:
            encoded = json.dumps(row, ensure_ascii=False, default=json_value)
            if size + len(encoded) <= 20000:
                result.append(row)
                size += len(encoded)
        return result


def retrieve(database, user, request):
    question = text(request, 'text', 3000)
    history = history_context(request)
    lookup = Retrieval(database, user, question, request.get('page', ''), history)
    return question, history, lookup.retrieve()
