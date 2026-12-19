import logging
from functools import lru_cache

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from .domain import Problem, coordinates, distance, text


logger = logging.getLogger(__name__)
GPS_ADDRESS_RADIUS_METRES = 150
GPS_ADDRESS_TYPES = ('PointAddress', 'InterpolatedAddress', 'Street')


@lru_cache(maxsize=1)
def client():
    return boto3.client('geo-places', config=Config(connect_timeout=2, read_timeout=3,
                                                    retries={'total_max_attempts': 1}))


def lookup(operation, **params):
    try:
        return getattr(client(), operation)(Language='en', PoliticalView='IND', **params)
    except ClientError as exc:
        code = exc.response['Error']['Code']
        if code == 'ResourceNotFoundException':
            raise Problem(404, 'This place could not be found. Search again.') from exc
        logger.warning('Places %s failed (%s)', operation, code)
        if code == 'ThrottlingException':
            raise Problem(429, 'Place search is busy. Try again shortly.') from exc
        raise Problem(503, 'Place search is temporarily unavailable. Try again shortly.') from exc
    except BotoCoreError as exc:
        logger.warning('Places %s failed (%s)', operation, type(exc).__name__)
        raise Problem(503, 'Place search is temporarily unavailable. Try again shortly.') from exc


def suggest(query):
    value = text(query, 'q', 150)
    if len(value) < 3:
        return []
    result = lookup('suggest', QueryText=value, Filter={'IncludeCountries': ['IND']},
                    BiasPosition=[78.9, 22.5], MaxResults=6)
    return [{'id': row['Place']['PlaceId'],
             'label': row['Title']}
            for row in result.get('ResultItems', [])
            if row.get('Place', {}).get('PlaceId') and row.get('Title')]


def resolve(query):
    result = lookup('get_place', PlaceId=text(query, 'id', 500),
                    IntendedUse='SingleUse' if query.get('preview') == 'true' else 'Storage')
    return mapped_location(result)


def reverse(data):
    point = coordinates(data)
    result = lookup('reverse_geocode', QueryPosition=[float(point['longitude']), float(point['latitude'])],
                    QueryRadius=GPS_ADDRESS_RADIUS_METRES, MaxResults=5,
                    Filter={'IncludePlaceTypes': list(GPS_ADDRESS_TYPES)}, IntendedUse='Storage')
    matches = []
    for item in result.get('ResultItems', []):
        if item.get('PlaceType') not in GPS_ADDRESS_TYPES:
            continue
        try:
            place = mapped_location(item)
        except Problem as exc:
            if exc.status != 422:
                raise
            continue
        metres = distance(point, place) * 1000
        if metres <= GPS_ADDRESS_RADIUS_METRES:
            matches.append((metres, place))
    if matches:
        return {**min(matches, key=lambda match: match[0])[1], **point}
    raise Problem(422, 'No usable address was found near your location. Search for an area or landmark.')


def mapped_location(result):
    address = result.get('Address', {})
    position = result.get('Position', [])
    if address.get('Country', {}).get('Code3') != 'IND' or len(position) != 2:
        raise Problem(422, 'Choose a location in India with a mapped position.')
    city = address.get('Locality') or (result.get('Title') if result.get('PlaceType') == 'Locality' else '')
    state = address.get('Region', {}).get('Name', '')
    if not city or not state:
        raise Problem(422, 'This result is missing its city or state. Choose a nearby landmark or locality.')
    area = address.get('SubDistrict') or address.get('District') or city
    return {**coordinates(dict(zip(('longitude', 'latitude'), position))),
            'city': city[:100], 'state': state[:100], 'area': area[:150],
            'address': (address.get('Label') or result.get('Title') or area)[:250]}
