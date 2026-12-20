"""Loopback-only development HTTP server for DynamoDB Local."""
import argparse
import os
from http import HTTPStatus
from pathlib import Path
from socketserver import ThreadingMixIn
from urllib.parse import parse_qsl, urlsplit
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

from .ai import handle_ai
from .domain import Problem, coordinates, record
from .http import BODY_LIMIT, handle_core, response, store
from .guest import handle_guest
from . import local_media, media
from .storage import WriteConflict


FIXTURES = {
    'local-reporter': {'sub': 'local-reporter', 'name': 'Local reporter', 'email': 'reporter@example.invalid'},
    'local-donor': {'sub': 'local-donor', 'name': 'Local donor', 'email': 'donor@example.invalid'},
    'local-donor-two': {'sub': 'local-donor-two', 'name': 'Second local donor', 'email': 'donor-two@example.invalid'},
    'local-ngo': {'sub': 'local-ngo', 'name': 'Local organisation', 'email': 'ngo@example.invalid'},
}


class LocalServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class LocalRequestHandler(WSGIRequestHandler):
    def log_message(self, format, *args):
        # Access logging is disabled because query strings can contain private location coordinates.
        pass


def app(environ, start):
    path = environ.get('PATH_INFO', '/')
    if path.startswith('/api/'):
        path = path[4:]
    method = environ['REQUEST_METHOD']
    length = int(environ.get('CONTENT_LENGTH') or 0)
    token = environ.get('HTTP_AUTHORIZATION', '').removeprefix('Bearer ')
    user = FIXTURES.get(token, {}) if os.environ.get('WARMCONNECT_LOCAL_FIXTURES') == '1' else {}
    if path.startswith('/media/local/') and local_media.enabled() and method != 'OPTIONS':
        try:
            status, headers, payload = local_media.serve(path, method, environ.get('CONTENT_TYPE', ''),
                                                        length, environ['wsgi.input'], media.matches_photo_content)
            headers['content-length'] = str(len(payload))
            start(f'{status} {HTTPStatus(status).phrase}', list(headers.items()))
            return [payload]
        except Problem as exc:
            result = response(exc.status, exc.body)
            payload = result['body'].encode('utf-8')
            start(f'{exc.status} {HTTPStatus(exc.status).phrase}', list(result['headers'].items()))
            return [payload]
    if length > BODY_LIMIT:
        result = response(413, {'message': 'The request body is too large.'})
    elif method == 'OPTIONS':
        result = {'statusCode': 204, 'headers': {}, 'body': ''}
    else:
        event = {'rawPath': path, 'requestContext': {'http': {'method': method}, 'requestId': 'local'},
                 'queryStringParameters': dict(parse_qsl(environ.get('QUERY_STRING', ''))),
                 'headers': {'idempotency-key': environ.get('HTTP_IDEMPOTENCY_KEY', ''),
                             'authorization': environ.get('HTTP_AUTHORIZATION', '')},
                 'body': environ['wsgi.input'].read(length)}
        if path.startswith('/guest/'):
            result = handle_guest(event)
        else:
            result = handle_ai(event, user) if path.startswith('/ai/') else handle_core(event, user)
    headers = result['headers']
    if environ.get('HTTP_ORIGIN') in {'http://127.0.0.1:5173', 'http://localhost:5173'}:
        headers.update({'access-control-allow-origin': environ['HTTP_ORIGIN'], 'vary': 'Origin',
                        'access-control-allow-headers': 'authorization,content-type,idempotency-key',
                        'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS'})
    payload = result['body'].encode('utf-8')
    headers['content-length'] = str(len(payload))
    status = result['statusCode']
    start(f'{status} {HTTPStatus(status).phrase}', list(headers.items()))
    return [payload]


def seed_local_organisation(database):
    org = record('organisation', id='local-organisation', name='Local Winter Aid (demo)', city='Jaipur',
                 type='Community organisation', contact='', description='Local development fixture.')
    org['location'] = {'area': 'Jaipur city centre', 'city': 'Jaipur',
                       **coordinates({'latitude': 26.9124, 'longitude': 75.7873})}
    membership = record('membership', id='local-ngo', organisationId=org['id'])
    changes = [(item, None) for item in (org, membership) if not database.get(item['key'])]
    existing = database.get(org['key'])
    if existing and not existing.get('location'):
        changes.append(({**existing, 'location': org['location']}, existing))
    if changes:
        try:
            database.write(changes)
        except WriteConflict:
            if not all(database.get(item['key']) for item, _ in changes):
                raise


def main():
    arguments = argparse.ArgumentParser(description=__doc__)
    arguments.add_argument('--port', type=int, default=8180)
    arguments.add_argument('--database', default=os.environ.get('DYNAMODB_ENDPOINT', 'http://127.0.0.1:8000'))
    arguments.add_argument('--fixtures', action='store_true', help='Enable local development identities')
    arguments.add_argument('--ollama-model', default=os.environ.get('WARMCONNECT_OLLAMA_MODEL', ''),
                           help='Installed Ollama model for local AI, for example qwen2.5:3b')
    options = arguments.parse_args()
    address = urlsplit(options.database)
    if address.scheme != 'http' or address.hostname not in {'127.0.0.1', 'localhost', '::1'}:
        arguments.error('A loopback DynamoDB Local endpoint is required.')
    os.environ['DYNAMODB_ENDPOINT'] = options.database
    os.environ['WARMCONNECT_LOCAL_FIXTURES'] = '1' if options.fixtures else '0'
    os.environ.setdefault('WARMCONNECT_GUEST_DEMO', '1' if options.fixtures else '0')
    os.environ.pop('WARMCONNECT_BEDROCK_MODEL_ID', None)
    os.environ['WARMCONNECT_LOCAL_SERVER'] = '1'
    os.environ['WARMCONNECT_OLLAMA_MODEL'] = options.ollama_model
    database = store()
    database.create_local_table()
    os.environ.setdefault('WARMCONNECT_LOCAL_MEDIA_DIR', str(Path.cwd() / '.local-media' / database.table))
    if options.fixtures:
        seed_local_organisation(database)
    with make_server('127.0.0.1', options.port, app, LocalServer, LocalRequestHandler) as server:
        print(f'WarmConnect local API listening at http://127.0.0.1:{options.port}', flush=True)
        server.serve_forever()


if __name__ == '__main__':
    main()
