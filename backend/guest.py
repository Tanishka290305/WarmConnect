"""Temporary, isolated demo sessions for visitors to the hosted application."""
import hashlib
import os
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from .domain import Problem, coordinates, record
from .http import body, logger, response, store, handle_core
from .service import Community


SESSION_SECONDS = 2 * 60 * 60


class GuestStore:
    """Keep demo keys and record kinds outside the live application's namespace."""

    def __init__(self, database, identifier, expires):
        self.database = database
        self.prefix = f'guest#{identifier}#'
        self.expires = expires

    def encode(self, row):
        encoded = {**row, 'key': self.prefix + row['key'], 'demoExpiresAt': self.expires}
        if 'kind' in row:
            encoded['kind'] = self.prefix + row['kind']
        return encoded

    def decode(self, row):
        return {**{key: value for key, value in row.items() if key != 'demoExpiresAt'},
                'key': row['key'].removeprefix(self.prefix), 'kind': row['kind'].removeprefix(self.prefix)}

    def get(self, key):
        row = self.database.get(self.prefix + key)
        return self.decode(row) if row else None

    def list(self, kind):
        return (self.decode(row) for row in self.database.list(self.prefix + kind))

    def write(self, updates, checks=()):
        self.database.write([(self.encode(row), self.encode(previous) if previous else None)
                             for row, previous in updates], [self.encode(row) for row in checks])


def subject(identifier, role):
    return f'guest-{identifier}-{role}'


def seed(database, identifier):
    ngo = subject(identifier, 'ngo')
    user = subject(identifier, 'user')
    reporter = subject(identifier, 'reporter')
    donor = subject(identifier, 'donor')
    city = {'city': 'Jaipur', 'state': 'Rajasthan'}

    def place(area, latitude, longitude):
        return {**city, 'area': area, 'address': '', 'landmark': '',
                **coordinates({'latitude': latitude, 'longitude': longitude})}

    organisation = record('organisation', id='demo-winter-aid', name='Demo Winter Aid',
                          type='Community organisation', city=city['city'], contact='',
                          location=place('Jaipur city centre', '26.9124', '75.7873'))
    rows = [organisation, record('membership', id=ngo, organisationId=organisation['id'])]
    for account_id, name in ((user, 'Guest User'), (ngo, 'Guest NGO'),
                             (reporter, 'Demo Reporter'), (donor, 'Demo Donor')):
        rows.append(record('profile', id=account_id, name=name, email='demo@example.invalid', phone='',
                           preferences={}, saved=[], **city))
    database.write([(row, None) for row in rows])

    reporting = Community(database, {'sub': reporter})
    reporting.weather.enabled = False
    reporting.create_request({'beneficiary': 'Someone else', 'contact': 'Demo contact',
                              'description': 'Warm blankets are needed for families sleeping outdoors.',
                              'location': place('Sitapura', '26.776', '75.836'), 'urgent': True,
                              'items': [{'category': 'Blankets', 'name': 'Blankets', 'quantity': 12}]}, 'demo-request-1')
    reporting.create_request({'beneficiary': 'Someone else', 'contact': 'Demo contact',
                              'description': 'Winter clothing for families in the community.',
                              'location': place('Malviya Nagar', '26.856', '75.810'),
                              'items': [{'category': 'Clothes', 'name': 'Clothes', 'quantity': 8}]}, 'demo-request-2')

    donating = Community(database, {'sub': donor})
    donating.create_offer({'contact': 'Demo contact', 'delivery': 'pickup',
                           'location': place('Sanganer', '26.820', '75.790'),
                           'items': [{'category': 'Blankets', 'name': 'Warm blankets', 'quantity': 15, 'condition': 'New'},
                                     {'category': 'Clothes', 'name': 'Winter clothing', 'quantity': 10,
                                      'condition': 'Gently used'}]}, 'demo-offer-1')

    from . import opportunities
    now = datetime.now(timezone.utc)
    opportunities.create(Community(database, {'sub': ngo}), {
        'title': 'Winter blanket distribution', 'description': 'Help the demo team distribute warm blankets.',
        'category': 'Blanket distribution', 'location': organisation['location'], 'contact': 'Demo contact',
        'startsAt': (now + timedelta(days=1)).isoformat(), 'endsAt': (now + timedelta(days=1, hours=2)).isoformat(),
        'volunteersRequired': 6,
    }, 'demo-opportunity-1')


def session_key(token):
    return 'guestSession#' + hashlib.sha256(token.encode()).hexdigest()


def start_session(database, data):
    role = data.get('role')
    if role not in ('user', 'ngo'):
        raise Problem(400, 'Choose Guest User or Guest NGO.')
    token = secrets.token_urlsafe(32)
    identifier = uuid4().hex
    expires = int(time.time()) + SESSION_SECONDS
    seed(GuestStore(database, identifier, expires), identifier)
    session = record('guestSession', id=session_key(token).split('#', 1)[1],
                     workspace=identifier, role=role, demoExpiresAt=expires)
    database.write([(session, None)])
    return response(201, {'accessToken': token, 'expiresAt': expires * 1000})


def handle_guest(event):
    method = event.get('requestContext', {}).get('http', {}).get('method')
    if method == 'OPTIONS':
        return {'statusCode': 204, 'headers': {}, 'body': ''}
    if os.environ.get('WARMCONNECT_GUEST_DEMO') != '1':
        return response(404, {'message': 'Guest demo access is unavailable.'})
    path = (event.get('rawPath') or '').removeprefix('/guest').rstrip('/')
    try:
        database = store()
        if method == 'POST' and path == '/session':
            return start_session(database, body(event))
        headers = {name.lower(): value for name, value in (event.get('headers') or {}).items()}
        authorization = headers.get('authorization', '')
        token = authorization[7:] if authorization.startswith('Bearer ') else ''
        session = database.get(session_key(token)) if re.fullmatch(r'[A-Za-z0-9_-]{43}', token) else None
        if not session or session['demoExpiresAt'] <= time.time():
            raise Problem(401, 'Your guest session expired. Start a new demo.')
        identifier = session['workspace']
        scoped = GuestStore(database, identifier, session['demoExpiresAt'])
        user = {'sub': subject(identifier, session['role']), 'email': 'demo@example.invalid'}
        forwarded = {**event, 'rawPath': path}
        if path in ('/ai/extract', '/ai/assistant') and method == 'POST':
            from .ai import handle_ai
            return handle_ai(forwarded, user, database=scoped)
        return handle_core(forwarded, user, database=scoped)
    except Problem as exc:
        return response(exc.status, exc.body)
    except Exception as exc:
        logger.error('Guest demo operation failed (%s)', type(exc).__name__)
        return response(500, {'message': 'WarmConnect could not open the demo. Try again.'})
