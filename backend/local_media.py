"""File-backed photo storage for the loopback development server."""
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import time

from .domain import Problem


_SECRET = secrets.token_bytes(32)
_PREFIX = '/media/local/'
_FORMATS = {'jpg': 'image/jpeg', 'png': 'image/png', 'webp': 'image/webp'}


def enabled():
    return bool(os.environ.get('WARMCONNECT_LOCAL_MEDIA_DIR'))


def photo_path(key):
    if not re.fullmatch(r'photos/[A-Za-z0-9_-]+/[a-f0-9]{32}\.(jpg|png|webp)', key):
        raise Problem(400, 'Invalid upload reference.')
    return Path(os.environ['WARMCONNECT_LOCAL_MEDIA_DIR']) / key


def signed_url(key, method, **details):
    payload = base64.urlsafe_b64encode(json.dumps({'key': key, 'method': method,
        'expires': time.time() + 300, **details}).encode()).decode().rstrip('=')
    signature = hmac.new(_SECRET, payload.encode(), hashlib.sha256).hexdigest()
    return '/api' + _PREFIX + payload + '.' + signature


def upload(key, content, size):
    return {'key': key, 'url': signed_url(key, 'PUT', content=content, size=size), 'method': 'PUT',
            'headers': {'Content-Type': content, 'If-None-Match': '*'}}


def read_url(key):
    return signed_url(key, 'GET')


def verify(key, formats, maximum, matches_content):
    path = photo_path(key)
    if not path.is_file():
        raise Problem(400, 'Upload the file before continuing.')
    content = _FORMATS[path.suffix[1:]]
    with path.open('rb') as stream:
        if content not in formats or not 1 <= path.stat().st_size <= maximum or not matches_content(content, stream.read(12)):
            raise Problem(400, 'The uploaded file type or size is invalid.')


def serve(path, method, content_type, length, stream, matches_content):
    try:
        payload, signature = path.removeprefix(_PREFIX).split('.')
        expected = hmac.new(_SECRET, payload.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise ValueError()
        details = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4)))
        if details['method'] != method or time.time() > details['expires']:
            raise ValueError()
    except (ValueError, KeyError, TypeError):
        raise Problem(403, 'This photo link is invalid or expired.')
    file = photo_path(details['key'])
    content = _FORMATS[file.suffix[1:]]
    if method == 'GET':
        if not file.is_file():
            raise Problem(404, 'The photo was not found.')
        return 200, {'content-type': content, 'cache-control': 'private, max-age=300',
                     'x-content-type-options': 'nosniff'}, file.read_bytes()
    if method != 'PUT' or not 1 <= length <= 800_000 or length != details['size'] or content_type != details['content'] or content_type != content:
        raise Problem(400, 'The uploaded file type or size is invalid.')
    data = stream.read(length)
    if len(data) != length or not matches_content(content, data):
        raise Problem(400, 'The file contents do not match the selected image format.')
    file.parent.mkdir(parents=True, exist_ok=True)
    try:
        with file.open('xb') as output:
            output.write(data)
    except FileExistsError:
        raise Problem(409, 'This photo has already been uploaded.')
    return 200, {'cache-control': 'no-store'}, b''
