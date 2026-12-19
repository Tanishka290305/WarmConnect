"""Role-aware data lookup for the WarmConnect chat assistant.

The assistant first works out what a message needs (a small model call, see ai.PLAN_PROMPT). This module
then reads only that data on the person's behalf and turns each record into one short numbered line, so the
answering call stays small. Button paths and labels are built here, never taken from model output.
"""
import re
from collections import Counter
from datetime import datetime
from difflib import get_close_matches
from functools import lru_cache
from urllib.parse import parse_qs, quote, urlsplit

from . import messages, opportunities
from .assistant_knowledge import NGO_TOPICS, PAGES
from .domain import CATEGORIES, Problem, coordinates, public_description, text
from .service import Community
from .weather import INDIA

TOOLS = ('nearby', 'my_requests', 'my_pledges', 'my_donations', 'activities', 'messages', 'impact', 'ngo')
HELP_TOPICS = tuple(dict.fromkeys(page[0] for page in PAGES))
DATA_LIMIT = 6000
EMPTY_PLAN = {'tools': [], 'category': '', 'place': '', 'about': '', 'help': []}

# Keyword fallback, used only when the planning call returns something unusable.
TOPIC_TOOLS = {'nearby': 'nearby', 'home': 'nearby', 'offer_help': 'nearby', 'requests': 'my_requests',
               'allocations': 'my_pledges', 'offers': 'my_donations', 'rewards': 'my_donations',
               'opportunities': 'activities', 'messages': 'messages', 'notifications': 'messages',
               'impact': 'impact', 'ngo': 'ngo'}

PLEDGE_STATES = {'reserved': 'pledged, not delivered yet', 'awaiting_confirmation': 'marked as delivered, waiting for confirmation',
                 'partially_delivered': 'partly delivered', 'delivered': 'delivered and confirmed', 'cancelled': 'cancelled'}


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


def clean(value, limit):
    return value.strip()[:limit] if isinstance(value, str) else ''


def known_category(value):
    folded = clean(value, 40).casefold()
    return next((name for name in CATEGORIES if folded in {name.casefold(), name.casefold().rstrip('s')}), '') if folded else ''


def parse_plan(value, organisation):
    """Validate the planning call's JSON. Unknown tools and topics are dropped."""
    if not isinstance(value, dict):
        return None
    tools = value.get('tools') if isinstance(value.get('tools'), list) else []
    topics = value.get('help') if isinstance(value.get('help'), list) else []
    return {'tools': list(dict.fromkeys(tool for tool in tools if tool in TOOLS and (tool != 'ngo' or organisation)))[:4],
            'category': known_category(value.get('category')),
            'place': clean(value.get('place'), 60), 'about': clean(value.get('about'), 80),
            'help': list(dict.fromkeys(topic for topic in topics if topic in HELP_TOPICS
                                       and (topic not in NGO_TOPICS or organisation)))[:2]}


def keyword_plan(question, history, organisation):
    tokens = question_words(question)

    def scored(query):
        # A word and its plural count once, so "blankets" does not outweigh a second, different word.
        return sorted(((len({token.rstrip('s') for token in query & words(page[3])}), page[0]) for page in PAGES
                       if page[0] not in NGO_TOPICS or organisation), key=lambda entry: -entry[0])

    ranking = scored(tokens)
    if ranking[0][0] <= 1 and history:
        tokens = tokens | words(history[-1]['question'])
        ranking = scored(tokens)
    topics = list(dict.fromkeys(topic for score, topic in ranking if score))[:3]
    return {'tools': list(dict.fromkeys(TOPIC_TOOLS[topic] for topic in topics if topic in TOPIC_TOOLS)),
            'category': next((name for name in sorted(CATEGORIES) if words(name) <= tokens), ''),
            'place': '', 'about': '', 'help': topics[:2]}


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


def place_context(raw):
    # The place the person chose for browsing (or their device location). Invalid values are ignored
    # rather than failing the chat. Coordinates are only used for distances; the model never sees them.
    if not isinstance(raw, dict):
        return None
    try:
        point = coordinates(raw)
    except Problem:
        return None
    return {**point, 'label': clean(raw.get('label'), 100), 'city': clean(raw.get('city'), 60)}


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


def read_request(request):
    return (text(request, 'text', 3000), history_context(request), request.get('page', ''),
            place_context(request.get('location')))


def day(value):
    try:
        date = datetime.fromisoformat(value).astimezone(INDIA)
    except (TypeError, ValueError):
        return ''
    return f"{date.day} {date.strftime('%b')}"


def place_name(location):
    location = location or {}
    return ', '.join(dict.fromkeys(filter(None, (location.get('area'), location.get('city')))))


def request_label(row):
    names = ', '.join(item['name'] for item in row['items'][:3])
    area = (row.get('location') or {}).get('area') or (row.get('location') or {}).get('city', '')
    return (names + ' needed in ' + area) if area else names + ' needed'


def item_status(item):
    name, status = item['name'], item.get('status')
    if item.get('quantityUnspecified'):
        # No count was given, so the status is a plain word, never "0 of 1".
        state = ('completed' if status == 'fulfilled' else 'help on the way'
                 if status in {'fully_pledged', 'in_progress'} else 'still needed')
        return f'{name}: {state}'
    if status == 'fulfilled':
        return f"{name}: all {item['total']} delivered"
    parts = [f"{item['outstanding']} of {item['total']} still needed" if item['outstanding'] else f"all {item['total']} pledged"]
    if item.get('reserved'):
        parts.append(f"{item['reserved']} pledged")
    if item.get('delivered'):
        parts.append(f"{item['delivered']} delivered")
    return f"{name}: {', '.join(parts)}"


def request_line(row, posted=False):
    parts = ['; '.join(item_status(item) for item in row['items'][:4])]
    if place_name(row.get('location')):
        parts.append(place_name(row.get('location')))
    if row.get('distance') is not None:
        parts.append(f"{row['distance']:g} km away")
    if row.get('beneficiary') == 'Animal':
        parts.append('for animals')
    if row.get('urgent') or row.get('priority') == 'urgent':
        parts.append('urgent')
    if row.get('requiredBy') and day(row['requiredBy']):
        parts.append('needed by ' + day(row['requiredBy']))
    if posted and day(row.get('createdAt')):
        parts.append('posted ' + day(row['createdAt']))
    if row.get('fulfilled'):
        parts.append('completed')
    description = (row.get('description') or '').strip()
    if description:
        parts.append('"' + description[:90] + '"')
    return ' · '.join(parts)


def pledge_line(row):
    item = row.get('item') or {}
    amount = '' if item.get('quantityUnspecified') else f"{row['quantity']} "
    where = place_name(row.get('location')) or 'a request'
    if row.get('mine'):
        lead = f"You pledged {amount}{item.get('name', '')} for a request in {where}"
    elif row.get('reporter'):
        lead = f"{amount}{item.get('name', '')} pledged to your request in {where}"
    else:
        lead = f"{amount}{item.get('name', '')} for a request in {where}, coordinated by your organisation"
    parts = [lead, PLEDGE_STATES.get(row.get('status'), str(row.get('status', '')))]
    if row.get('deliveryTime') and day(row['deliveryTime']) and row.get('status') == 'reserved':
        parts.append('delivery planned ' + day(row['deliveryTime']))
    if row.get('canSubmit'):
        parts.append('next step: mark it as delivered')
    elif row.get('canConfirm'):
        parts.append('next step: confirm you received it')
    return ' · '.join(parts)


def offer_line(row):
    parts = [f"{row['name']}: {row['available']} of {row['total']} available", str(row.get('status', ''))]
    if place_name(row.get('location')):
        parts.append(place_name(row.get('location')))
    return ' · '.join(parts)


def activity_line(row):
    parts = [row['title']]
    if row.get('organisationName'):
        parts.append('by ' + row['organisationName'])
    if day(row.get('startsAt')):
        parts.append(day(row['startsAt']))
    if place_name(row.get('location')):
        parts.append(place_name(row.get('location')))
    if row.get('volunteersRequired'):
        parts.append(f"{row['volunteersRequired']} volunteers needed, {row.get('interestedCount', 0)} interested")
    if row.get('interested'):
        parts.append('you are interested')
    return ' · '.join(parts)


def flat(value):
    if isinstance(value, dict):
        return '; '.join(f'{key}: {flat(item)}' for key, item in value.items() if item not in (None, '', {}, []))
    if isinstance(value, (list, tuple)):
        return ', '.join(flat(item) for item in value)
    return str(value)


def render(sources):
    """The model sees short numbered lines; paths, coordinates and labels stay on the server."""
    return '\n'.join(f"[{row['id']}] {row['title']}: {flat(row['data'])}" for row in sources)


class Retrieval:
    def __init__(self, database, user, question, page='', history=(), location=None):
        self.service = Community(database, user, include_photo_urls=False)
        # The assistant's IAM role is read-only. Use existing cached forecasts;
        # the core application refreshes those forecasts on its normal routes.
        self.service.weather.enabled = False
        self.user = self.service.user_id()
        self.org = self.service.organisation_for_user()
        self.profile = database.get('profile#' + self.user) or self.service.profile_record(self.user)
        self.question = question
        self.history = history
        self.location = location
        self.path, self.params = page_context(page)
        self.sources = []
        self.focus = question_words(question)
        self.plan = dict(EMPTY_PLAN)
        self._pledges = None

    def add(self, title, path, data, kind='live', label=None):
        # IDs, URLs and button labels are generated by the backend, never taken from model output.
        self.sources.append({'id': str(len(self.sources) + 1), 'title': title, 'label': label or title,
                             'path': path, 'kind': kind, 'data': data})

    def ranked(self, rows, describe, limit):
        # Without a specific record in mind the original order (nearest, newest or most urgent) is kept.
        if not self.plan['about']:
            return rows[:limit]
        return sorted(rows, key=lambda row: -len(self.focus & words(describe(row))))[:limit]

    def pledges(self):
        if self._pledges is None:
            self._pledges = self.service.allocations({})
        return self._pledges

    def profile_context(self):
        role = 'individual'
        if self.org:
            organisation = self.service.require('organisation', self.org)
            role = 'member of the organisation ' + organisation.get('name', '')
        details = {'name': self.profile.get('name', ''), 'role': role, 'profileCity': self.profile.get('city', '')}
        if self.location:
            details['ownLocation'] = self.location['label'] or self.location['city'] or 'chosen on the map'
        self.add('Your profile', '/profile', details)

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
                    line = request_line(row, posted=True)
                    forecast = self.service.weather.read(row['location'])
                    if forecast and forecast.get('forecastMinimum') is not None:
                        line += f" · forecast low {forecast['forecastMinimum']}°C"
                    self.add('Request on screen', '/requests/' + identifier, line, label=request_label(row))
                elif kind == 'chats':
                    row = messages.thread(self.service, identifier)
                    # Conversation access is checked before messages are returned.
                    recent = ' | '.join(('you: ' if item['mine'] else 'them: ') + public_description(item['text'][:160], ())
                                        for item in row['messages'][-4:])
                    self.add('Chat on screen', '/chats/' + identifier, f"{row['title']} · {row['topic']} · {recent}")
                elif identifier != 'new':
                    row = opportunities.view(self.service, self.service.require('opportunity', identifier), self.user)
                    self.add('Activity on screen', self.path, activity_line(row), label=row['title'])
            if self.path in {'/pickup', '/distribution', '/donations/track'} and self.params.get('offer'):
                identifier = self.params['offer']
                if not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', identifier):
                    return
                if self.path == '/pickup':
                    self.service.org_id()
                row = self.service.view_offer(identifier)
                self.add('Donation on screen', self.path + '?offer=' + identifier, offer_line(row))
            if self.path in {'/commitment', '/confirm'} and self.params.get('allocation'):
                identifier = self.params['allocation']
                if not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', identifier):
                    return
                row = self.service.get_allocation(identifier)
                path = '/requests/' + row['requestId'] if self.org else '/commitment?allocation=' + identifier
                self.add('Pledge on screen', path, pledge_line(row))
        except Problem as exc:
            if exc.status not in {403, 404}:
                raise
            self.add('Record on screen', '/home', 'This record is unavailable to your account.')

    def origin(self):
        if self.path in {'/nearby', '/map', '/volunteer'} and 'latitude' in self.params:
            try:
                return coordinates(self.params)
            except Problem:
                pass
        return {key: self.location[key] for key in ('latitude', 'longitude')} if self.location else None

    def nearby(self):
        origin = self.origin()
        rows = self.service.requests({'open': 'true', 'radius': 'all', **(origin or {})})
        category, place = self.plan['category'], self.plan['place']
        city = (self.profile.get('city') or '').strip()

        def wanted(row):
            return not category or any(item['category'] == category for item in row['items'])

        def count(values):
            return f"{len(values)} open request{'s' if len(values) != 1 else ''}" + (' for ' + category if category else '')

        if place:
            folded = place.casefold()
            local = [row for row in rows if folded in ' '.join(filter(None, (
                row['location'].get('area'), row['location'].get('city'), row['location'].get('state')))).casefold()]
            scope = 'in ' + place
        elif origin:
            local, scope = rows, "sorted by distance from the user's location"
        elif city:
            local = [row for row in rows if row['location'].get('city', '').casefold() == city.casefold()]
            scope = 'in ' + city
        else:
            local, scope = rows, 'across all cities'
        shown = [row for row in local if wanted(row)]
        summary = f'{count(shown)} {scope}'
        if not shown and local is not rows:
            # Nothing matching here: the nearest matching requests elsewhere help more than other items.
            shown = [row for row in rows if wanted(row)]
            summary += f"; {count(shown)} elsewhere" + (', nearest first' if origin else '')
        if not shown and category:
            shown = local or rows
            summary = f'No open requests for {category} right now. Other open requests' + (', nearest first' if origin else '')
        if shown and shown[0].get('distance') is not None:
            summary += f" (nearest is {shown[0]['distance']:g} km away)"
        if len(rows) == 150:
            summary += ' (list may be limited)'
        browse = '/nearby' + ('?category=' + quote(category) if category else '')
        self.add('Open requests', browse, summary,
                 label='See all requests' + (' for ' + category.lower() if category else ''))
        for row in self.ranked(shown, lambda row: request_label(row) + ' ' + row.get('description', ''), 4):
            self.add('Open request', '/requests/' + row['id'], request_line(row), label=request_label(row))

    def my_requests(self):
        rows = self.service.requests({'mine': 'true', 'radius': 'all'})
        active = [row for row in rows if not row['fulfilled']]
        waiting = sum(bool(row['reporter'] and row['canConfirm']) for row in self.pledges())
        summary = (f'{len(rows)} requests: {len(active)} active, {len(rows) - len(active)} completed' if rows
                   else 'The user has not posted any requests yet')
        if waiting:
            summary += f'; {waiting} deliveries waiting for your confirmation'
        self.add('Your requests', '/my-requests', summary, label='My requests')
        ordered = active + [row for row in rows if row['fulfilled']]
        for row in self.ranked(ordered, lambda row: request_label(row) + ' ' + row.get('description', ''), 4):
            self.add('Your request', '/requests/' + row['id'], request_line(row, posted=True),
                     label='Your request: ' + request_label(row))

    def my_pledges(self):
        rows = [row for row in self.pledges() if row.get('status') != 'cancelled']
        counts = Counter(row.get('status') for row in rows)
        summary = (f"{len(rows)} pledges: {counts['reserved']} not delivered yet, {counts['awaiting_confirmation']} waiting for "
                   f"confirmation, {counts['partially_delivered']} partly delivered, {counts['delivered']} delivered"
                   if rows else 'No pledges yet')
        self.add('Request assignments' if self.org else 'Your pledges', '/ngo/requests' if self.org else '/commitment',
                 summary, label='Requests' if self.org else 'My commitments')
        ordered = sorted(rows, key=lambda row: not (row.get('canSubmit') or row.get('canConfirm')))
        for row in self.ranked(ordered, pledge_line, 4):
            name = (row.get('item') or {}).get('name', '')
            if self.org:
                path, label = '/requests/' + row['requestId'], 'Request in ' + (place_name(row.get('location')) or 'your area')
            elif row.get('mine'):
                path = '/commitment?allocation=' + row['id']
                label = 'Your pledge: ' + name + ' for ' + ((row.get('location') or {}).get('area') or 'a request')
            else:
                path = ('/confirm?allocation=' + row['id']) if row.get('canConfirm') else '/requests/' + row['requestId']
                label = ('Confirm ' if row.get('canConfirm') else 'Pledge: ') + name + ' delivery'
            self.add('Pledge', path, pledge_line(row), label=label)

    def my_donations(self):
        rows = self.service.offers({'mine': 'true'})
        totals, month = Counter(), Counter()
        now = datetime.now(INDIA)
        for delivery in self.service.store.list('delivery'):
            if delivery.get('donorId') != self.user:
                continue
            totals[delivery['category']] += delivery['quantity']
            date = datetime.fromisoformat(delivery['createdAt']).astimezone(INDIA)
            if (date.year, date.month) == (now.year, now.month):
                month[delivery['category']] += delivery['quantity']
        self.add('Your donation history', '/donations/track',
                 {'listedDonations': len(rows), 'confirmedThisMonthByCategory': dict(month),
                  'confirmedLifetimeByCategory': dict(totals), 'rewardPoints': sum(totals.values()) * 10,
                  'certificateAvailable': bool(totals)}, label='My donations')
        for row in self.ranked(rows, offer_line, 3):
            self.add('Your listed donation', '/donations/track', offer_line(row), label='My donations')

    def activities(self):
        query = {key: value for key, value in self.params.items() if key in {'city', 'category', 'from', 'until'}} if self.path == '/opportunities' else {}
        rows = opportunities.discover(self.service, query, personalised=True)
        mine = sum(bool(row.get('interested')) for row in rows)
        self.add('Volunteer activities', '/opportunities', f'{len(rows)} open activities; you are interested in {mine}',
                 label='Volunteer opportunities')
        for row in self.ranked(rows, activity_line, 3):
            self.add('Activity', '/opportunities/' + row['id'], activity_line(row), label=row['title'])

    def conversations(self):
        rows = messages.list_conversations(self.service)
        self.add('Your chats', '/chats', f"{len(rows)} conversations, {sum(row['unread'] for row in rows)} unread", label='Chats')
        for row in self.ranked(rows, lambda row: row['title'] + ' ' + row.get('topic', ''), 3):
            last = public_description((row.get('lastMessage') or '')[:80], ())
            self.add('Chat', '/chats/' + row['id'], ' · '.join(filter(None, (
                row['title'], row.get('topic'), 'unread' if row['unread'] else '', last and 'last: ' + last))), label=row['title'])

    def impact(self):
        values = self.service.impact({})
        self.add('Community impact', '/impact', {key: value for key, value in values.items()
                                                 if isinstance(value, (int, float, str)) and not isinstance(value, bool)})

    def ngo(self):
        if not self.org:
            return
        offers = self.service.offers({})
        stock = [row for row in offers if row['organisationId'] == self.org and row['status'] == 'collected']
        pickups = [row for row in offers if row['delivery'] != 'personal' and row['status'] not in {'collected', 'delivered'}]
        inventory = Counter()
        for row in stock:
            inventory[row['category']] += row['available']
        requests = [row for row in self.service.requests({'radius': 'all'}) if row['organisationId'] == self.org]
        unfulfilled = [row for row in requests if not row['fulfilled']]
        activities = [row for row in self.service.store.list('opportunity') if row['organisationId'] == self.org]
        self.add('Organisation dashboard', '/ngo', {
            'availableStockByCategory': dict(inventory), 'pickupsWaiting': len(pickups),
            'assignedRequests': len(requests), 'assignedUnfulfilled': len(unfulfilled),
            'publishedActivities': len(activities)}, label='Donations')
        for row in stock[:2]:
            self.add('Organisation stock', '/distribution?offer=' + row['id'], offer_line(row), label='Distribute ' + row['name'])
        for row in pickups[:2]:
            self.add('Collection waiting', '/pickup?offer=' + row['id'], offer_line(row), label='Collect ' + row['name'])
        for row in unfulfilled[:3]:
            self.add('Assigned request', '/requests/' + row['id'], request_line(row), label=request_label(row))

    def help(self, topics):
        accessible = [page for page in PAGES if (page[0] not in NGO_TOPICS or self.org) and page[1] != '/review'
                      and (not self.org or page[1] != '/commitment')]
        chosen = [page for topic in topics for page in accessible if page[0] == topic][:3]
        for _, path, title, _, guide in chosen:
            self.add(title, path, guide, 'guide')

    def collect(self, plan):
        own = ' '.join(filter(None, ((self.location or {}).get('label'), (self.location or {}).get('city')))).casefold()
        if plan['place'] and own and (plan['place'].casefold() in own or own in plan['place'].casefold()):
            # The person's own location is not a search filter: requests are already sorted by distance from it.
            plan = {**plan, 'place': ''}
        if (plan['about'] or plan['place']) and 'nearby' not in plan['tools']:
            # A request named by item or place may be anyone's, so open requests are checked as well.
            plan = {**plan, 'tools': plan['tools'] + ['nearby']}
        self.plan = plan
        if plan['about']:
            self.focus |= question_words(plan['about'])
        self.profile_context()
        self.selected_record()
        tools = {'nearby': self.nearby, 'my_requests': self.my_requests, 'my_pledges': self.my_pledges,
                 'my_donations': self.my_donations, 'activities': self.activities, 'messages': self.conversations,
                 'impact': self.impact, 'ngo': self.ngo}
        for tool in plan['tools']:
            tools[tool]()
        self.help(plan['help'])
        # Bound what the answering call reads. Earlier sources (profile, screen, summaries) come first.
        result, size = [], 0
        for row in self.sources:
            size += len(flat(row['data'])) + len(row['title']) + 8
            if size > DATA_LIMIT:
                break
            result.append(row)
        return result


def retrieve(database, user, request, plan=None):
    question, history, page, location = read_request(request)
    lookup = Retrieval(database, user, question, page, history, location)
    return question, history, lookup.collect(plan or keyword_plan(question, history, lookup.org))
