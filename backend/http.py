import base64
import json
import logging
import os
import re
from decimal import Decimal
from functools import lru_cache
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from .domain import Problem
from . import opportunities, places
from . import media, messages, voice
from .insights import contribution_summary
from .service import Community
from .storage import Store, json_value


logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)
BODY_LIMIT = 32768
IDENTIFIER = r'(?P<identifier>[a-zA-Z0-9_-]{1,64})'


def response(status, payload):
    return {'statusCode': status, 'headers': {'content-type': 'application/json; charset=utf-8',
                                              'cache-control': 'no-store'},
            'body': json.dumps(payload, ensure_ascii=False, default=json_value)}


def body(event):
    raw = event.get('body') or ''
    if not raw:
        return {}
    try:
        if event.get('isBase64Encoded'):
            raw = base64.b64decode(raw, validate=True)
        if len(raw) > BODY_LIMIT:
            raise Problem(413, 'The request body is too large.')
        value = json.loads(raw, parse_float=Decimal, parse_constant=lambda _: None)
    except (ValueError, UnicodeError) as exc:
        raise Problem(400, 'Send a valid JSON object.') from exc
    if not isinstance(value, dict):
        raise Problem(400, 'Send a valid JSON object.')
    return value


def claims(event):
    values = event.get('requestContext', {}).get('authorizer', {}).get('jwt', {}).get('claims', {})
    return values if values.get('token_use') == 'access' else {}


class RejectRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        return None


@lru_cache(maxsize=1)
def cognito_client():
    # GetUser is authorised by the access token; short limits keep the profile request within the Lambda timeout.
    return boto3.client('cognito-idp', config=Config(connect_timeout=2, read_timeout=4, retries={'max_attempts': 2}))


def profile_attributes(user, headers):
    endpoint = os.environ.get('WARMCONNECT_COGNITO_USERINFO_URL', '')
    bearer = headers.get('authorization', '')
    if not bearer.startswith('Bearer '):
        return user
    try:
        if 'aws.cognito.signin.user.admin' in user.get('scope', '').split():
            result = cognito_client().get_user(AccessToken=bearer[7:])
            values = {entry['Name']: entry['Value'] for entry in result['UserAttributes']}
        elif endpoint.startswith('https://'):
            request = Request(endpoint, headers={'Authorization': bearer, 'Accept': 'application/json'})
            with build_opener(RejectRedirect).open(request, timeout=4) as result:
                values = json.loads(result.read(8192))
        else:
            return user
    except (BotoCoreError, ClientError, URLError, ValueError, TimeoutError):
        logger.warning('Cognito returned unavailable profile attributes')
        return user
    if not isinstance(values, dict) or values.get('sub') != user.get('sub'):
        return user
    updated = user.copy()
    name = values.get('name')
    if isinstance(name, str) and 0 < len(name) <= 100:
        updated['name'] = name
    email = values.get('email')
    if values.get('email_verified') in ('true', True) and isinstance(email, str) and 0 < len(email) <= 254:
        updated['email'] = email
    return updated


@lru_cache(maxsize=1)
def store():
    return Store()


def routes(method, path, params, service, data, token):
    from . import matching
    request_routes = {
        ('GET', '/smart-matching'): lambda: matching.overview(service),
        ('GET', '/requests'): lambda: service.requests({**params, 'open': 'true'}),
        ('GET', '/requests/nearby'): lambda: service.nearby_requests({**params, 'open': 'true'}),
        ('GET', '/profile/requests'): lambda: service.requests({**params, 'mine': 'true'}),
        ('POST', '/requests'): lambda: service.create_request(data, token),
        ('GET', '/offers'): lambda: service.offers(params),
        ('GET', '/offers/nearby'): lambda: service.nearby_offers(params),
        ('POST', '/offers'): lambda: service.create_offer(data, token),
        ('GET', '/allocations'): lambda: service.allocations(params),
        ('POST', '/allocations'): lambda: service.create_allocations(data, token),
        ('GET', '/profile'): service.profile,
        ('GET', '/profile/rewards'): lambda: contribution_summary(service),
        ('PATCH', '/profile'): lambda: service.update_profile(data, token),
        ('GET', '/organisations'): service.organisations,
        ('GET', '/groups'): lambda: service.groups(params),
        ('GET', '/impact'): lambda: service.impact(params),
        ('GET', '/weather'): lambda: service.forecast(params),
        ('GET', '/opportunities'): lambda: opportunities.discover(service, params),
        ('GET', '/profile/opportunities'): lambda: opportunities.discover(service, params, personalised=True),
        ('POST', '/opportunities'): lambda: opportunities.create(service, data, token),
        ('POST', '/media/photos/upload'): lambda: media.upload(data, service.user_id(), 'photo'),
        ('POST', '/voice/session'): lambda: voice.session(service.store, service.user_id(), data),
        ('GET', '/conversations'): lambda: messages.list_conversations(service),
    }
    if (method, path) in request_routes:
        return (201 if method == 'POST' else 200), request_routes[method, path]()
    patterns = (
        ('GET', f'/smart-matching/{IDENTIFIER}', lambda identifier: matching.candidates(service, identifier, params)),
        ('POST', f'/smart-matching/{IDENTIFIER}', lambda identifier: matching.confirm(service, identifier, data, token)),
        ('GET', f'/requests/{IDENTIFIER}', service.get_request),
        ('PATCH', f'/requests/{IDENTIFIER}', lambda identifier: service.edit_request(identifier, data, token)),
        ('POST', f'/requests/{IDENTIFIER}/adopt', lambda identifier: service.adopt(identifier, data, token)),
        ('GET', f'/requests/{IDENTIFIER}/photo', service.request_photo),
        ('GET', f'/requests/{IDENTIFIER}/coordination', service.coordination),
        ('GET', f'/offers/{IDENTIFIER}', lambda identifier: service.view_offer(identifier)),
        ('GET', f'/offers/{IDENTIFIER}/matches', service.matches),
        ('GET', f'/offers/{IDENTIFIER}/photo', service.offer_photo),
        ('PATCH', f'/offers/{IDENTIFIER}', lambda identifier: service.update_offer(identifier, data, token)),
        ('GET', f'/allocations/{IDENTIFIER}', service.get_allocation),
        ('GET', f'/opportunities/{IDENTIFIER}', lambda identifier: opportunities.view(
            service, service.require('opportunity', identifier))),
        ('GET', f'/profile/opportunities/{IDENTIFIER}', lambda identifier: opportunities.view(
            service, service.require('opportunity', identifier), service.user_id())),
        ('POST', f'/opportunities/{IDENTIFIER}/interest', lambda identifier: opportunities.interest(
            service, identifier, data, token)),
        ('GET', f'/conversations/{IDENTIFIER}', lambda identifier: messages.thread(service, identifier)),
        ('POST', f'/conversations/{IDENTIFIER}', lambda identifier: messages.send(service, identifier, data, token)),
        ('POST', f'/conversations/{IDENTIFIER}/read', lambda identifier: messages.mark_read(service, identifier, data, token)),
        ('PATCH', f'/allocations/{IDENTIFIER}', lambda identifier: service.update_allocation(identifier, data, token)),
    )
    for verb, pattern, action in patterns:
        match = re.fullmatch(pattern, path) if method == verb else None
        if match:
            return 200, action(**match.groupdict())
    raise Problem(404, 'Endpoint was not found.')


def handle_core(event, user, *, database=None):
    http = event.get('requestContext', {}).get('http', {})
    method = http.get('method')
    path = (event.get('rawPath') or http.get('path') or '/').rstrip('/') or '/'
    if method == 'OPTIONS':
        # API Gateway adds the CORS headers using the stage's configured origins.
        return {'statusCode': 204, 'headers': {}, 'body': ''}
    if method == 'GET' and path == '/health':
        return response(200, {'status': 'ok'})
    try:
        params = event.get('queryStringParameters') or {}
        headers = {key.lower(): value for key, value in (event.get('headers') or {}).items()}
        token = headers.get('idempotency-key', '')
        data = body(event) if method in {'POST', 'PATCH'} else {}
        if method == 'GET' and path in ('/places/search', '/places/details'):
            lookup = places.suggest if path == '/places/search' else places.resolve
            return response(200, lookup(params))
        if method == 'POST' and path == '/places/reverse':
            return response(200, places.reverse(data))
        if database is None:
            database = store()
        if path == '/profile' and user.get('sub') and not user.get('email'):
            saved = database.get('profile#' + user['sub'])
            if not saved or not saved.get('email'):
                user = profile_attributes(user, headers)
        status, result = routes(method, path, params, Community(database, user), data, token)
        return response(status, result)
    except Problem as exc:
        return response(exc.status, exc.body)
    except Exception as exc:
        logger.error('Core operation failed (%s) for request %s', type(exc).__name__,
                     event.get('requestContext', {}).get('requestId', 'local'))
        return response(500, {'message': 'WarmConnect could not complete this operation.'})


def core_handler(event, context):
    if (event.get('rawPath') or '').startswith('/guest/'):
        from .guest import handle_guest
        return handle_guest(event)
    return handle_core(event, claims(event))
