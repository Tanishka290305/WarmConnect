import os
import re
from uuid import uuid4

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .domain import Problem, integer, text
from . import local_media


IMAGE_FORMATS = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp'}
AUDIO_FORMATS = {'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/wav': 'wav', 'audio/mpeg': 'mp3'}
VOICE_MAX = 8_000_000
PHOTO_MAX = 800_000


def bucket():
    value = os.environ.get('WARMCONNECT_MEDIA_BUCKET')
    if not value:
        raise Problem(503, 'Media uploads are unavailable in this environment.')
    return value


def s3():
    region = os.environ.get('AWS_REGION', 'ap-south-1')
    return boto3.client('s3', region_name=region, endpoint_url=f'https://s3.{region}.amazonaws.com',
                        config=Config(signature_version='s3v4', s3={'addressing_style': 'virtual'}))


def upload(data, subject, kind):
    if kind == 'photo':
        return photo_upload(data, subject)
    prefix, formats, budget = 'audio', AUDIO_FORMATS, VOICE_MAX
    content = text(data, 'contentType', 45).split(';', 1)[0]
    if content not in formats:
        raise Problem(400, 'Choose a supported file format.')
    key = f'{prefix}/{subject}/{uuid4().hex}.{formats[content]}'
    signed = s3().generate_presigned_post(bucket(), key, Fields={'Content-Type': content},
                                         Conditions=[{'Content-Type': content}, ['content-length-range', 1, budget]],
                                         ExpiresIn=300)
    return {'key': key, **signed}


def photo_upload(data, subject):
    content = text(data, 'contentType', 45)
    if content not in IMAGE_FORMATS:
        raise Problem(400, 'Choose a JPEG, PNG or WebP image.')
    size = integer(data, 'size', maximum=PHOTO_MAX)
    key = f'photos/{subject}/{uuid4().hex}.{IMAGE_FORMATS[content]}'
    if local_media.enabled():
        return local_media.upload(key, content, size)
    url = s3().generate_presigned_url('put_object', Params={
        'Bucket': bucket(), 'Key': key, 'ContentType': content, 'ContentLength': size, 'IfNoneMatch': '*',
    }, ExpiresIn=300)
    return {'key': key, 'url': url, 'method': 'PUT',
            'headers': {'Content-Type': content, 'If-None-Match': '*'}}


def matches_photo_content(content, data):
    if content == 'image/jpeg':
        return data.startswith(b'\xff\xd8\xff')
    if content == 'image/png':
        return data.startswith(b'\x89PNG\r\n\x1a\n')
    return data.startswith(b'RIFF') and data[8:12] == b'WEBP'


def verify_upload(key, subject, prefix, formats, maximum):
    extensions = '|'.join(formats.values())
    if not re.fullmatch(rf'{prefix}/{re.escape(subject)}/[a-f0-9]{{32}}\.({extensions})', key):
        raise Problem(400, 'Invalid upload reference.')
    if prefix == 'photos' and local_media.enabled():
        local_media.verify(key, formats, maximum, matches_photo_content)
        return
    client, name = s3(), bucket()
    try:
        metadata = client.head_object(Bucket=name, Key=key)
    except ClientError as exc:
        if exc.response['Error']['Code'] in {'403', '404', 'NoSuchKey', 'NotFound'}:
            raise Problem(400, 'Upload the file before continuing.') from exc
        raise
    if (metadata.get('ContentType') not in formats
            or not 1 <= metadata.get('ContentLength', 0) <= maximum):
        raise Problem(400, 'The uploaded file type or size is invalid.')
    if prefix == 'photos':
        content = metadata['ContentType']
        data = client.get_object(Bucket=name, Key=key, Range='bytes=0-11')
        with data['Body'] as body:
            if not key.endswith('.' + IMAGE_FORMATS[content]) or not matches_photo_content(content, body.read(12)):
                raise Problem(400, 'The file contents do not match the selected image format.')


def photo_url(key):
    if local_media.enabled():
        return local_media.read_url(key)
    return s3().generate_presigned_url('get_object', Params={'Bucket': bucket(), 'Key': key}, ExpiresIn=300)


def start_transcription(data, subject):
    key = text(data, 'key', 170)
    verify_upload(key, subject, 'audio', AUDIO_FORMATS, VOICE_MAX)
    media_bucket = bucket()
    prefix = os.environ.get('WARMCONNECT_JOB_PREFIX', 'warmconnect-dev')
    suffix = key.rsplit('/', 1)[1].split('.', 1)[0]
    job = f'{prefix}-{subject}-{suffix}'
    client = boto3.client('transcribe')
    language = data.get('language', 'Hindi + English')
    if language == 'Hindi + English':
        language_options = {'IdentifyMultipleLanguages': True, 'LanguageOptions': ['hi-IN', 'en-IN']}
    elif language in ('Hindi', 'English'):
        language_options = {'LanguageCode': 'hi-IN' if language == 'Hindi' else 'en-IN'}
    else:
        raise Problem(400, 'Choose a supported voice language.')
    try:
        client.start_transcription_job(TranscriptionJobName=job, **language_options,
                                       Media={'MediaFileUri': f's3://{media_bucket}/{key}'},
                                       OutputBucketName=media_bucket, OutputKey=f'transcripts/{subject}/{job}.json')
    except client.exceptions.ConflictException:
        pass
    return {'job': job}


def transcription(job, subject):
    prefix = os.environ.get('WARMCONNECT_JOB_PREFIX', 'warmconnect-dev')
    if not re.fullmatch(rf'{re.escape(prefix)}-{re.escape(subject)}-[a-f0-9]{{32}}', job):
        raise Problem(404, 'Transcription job was not found.')
    media_bucket = bucket()
    client = boto3.client('transcribe')
    state = client.get_transcription_job(TranscriptionJobName=job)['TranscriptionJob']['TranscriptionJobStatus']
    if state != 'COMPLETED':
        return {'status': state}
    payload = s3().get_object(Bucket=media_bucket, Key=f'transcripts/{subject}/{job}.json')
    import json
    with payload['Body'] as body:
        transcripts = json.loads(body.read(300_000))['results']['transcripts']
    return {'status': state, 'text': ' '.join(row['transcript'] for row in transcripts)[:3000]}
