import os
import time
from urllib.parse import urlencode

import boto3
from botocore.auth import SigV4QueryAuth
from botocore.awsrequest import AWSRequest

from .domain import Problem, record
from .storage import WriteConflict


SAMPLE_RATE = 16000
SESSION_SECONDS = 60
SIGNATURE_SECONDS = 30
WINDOW_SECONDS = 600
MAX_SESSIONS = 8
LANGUAGES = {
    'English': {'language-code': 'en-IN'},
    'Hindi': {'language-code': 'hi-IN'},
    'Hindi + English': {'identify-multiple-languages': 'true', 'language-options': 'hi-IN,en-IN'},
}


def reserve_session(database, subject, now):
    key = f'voiceQuota#{subject}'
    for _ in range(5):
        previous = database.get(key)
        if previous and previous['endsAt'] > now:
            if previous['count'] >= MAX_SESSIONS:
                raise Problem(429, 'Voice session limit reached. Try again in a few minutes.')
            if now - previous['startedAt'] < 5:
                raise Problem(429, 'Wait a few seconds before starting another voice session.')
            updated = {**previous, 'count': previous['count'] + 1, 'startedAt': now}
        else:
            updated = record('voiceQuota', id=subject, count=1, startedAt=now, endsAt=now + WINDOW_SECONDS)
        try:
            database.write([(updated, previous)])
            return
        except WriteConflict:
            continue
    raise Problem(503, 'Could not start a voice session. Please try again.')


def session(database, subject, data):
    if os.environ.get('WARMCONNECT_VOICE_STREAMING') != '1':
        raise Problem(503, 'Voice streaming is unavailable. You can type your update.')
    language = data.get('language', 'Hindi + English')
    if not isinstance(language, str) or language not in LANGUAGES:
        raise Problem(400, 'Choose a supported voice language.')
    credentials = boto3.Session().get_credentials()
    if credentials is None:
        raise Problem(503, 'Voice streaming is unavailable. You can type your update.')
    region = os.environ.get('AWS_REGION', 'ap-south-1')
    query = {'media-encoding': 'pcm', 'sample-rate': str(SAMPLE_RATE), **LANGUAGES[language]}
    endpoint = f'wss://transcribestreaming.{region}.amazonaws.com:8443/stream-transcription-websocket'
    request = AWSRequest(method='GET', url=f'{endpoint}?{urlencode(query)}')
    signer = SigV4QueryAuth(credentials.get_frozen_credentials(), 'transcribe', region, expires=SIGNATURE_SECONDS)
    reserve_session(database, subject, int(time.time()))
    signer.add_auth(request)
    return {'url': request.url, 'sampleRate': SAMPLE_RATE, 'maxSeconds': SESSION_SECONDS}
