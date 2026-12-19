import math
import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from uuid import uuid4


class Problem(Exception):
    def __init__(self, status, message, **detail):
        self.status = status
        self.body = {'message': message, **detail}


REQUEST_CATEGORIES = {'Blankets', 'Food', 'Clothes', 'Animal assistance', 'Medical assistance'}
CATEGORIES = REQUEST_CATEGORIES | {'Shelter', 'Animal bedding', 'Volunteering'}
MAX_ITEMS = 15


def record(kind, **fields):
    identifier = fields.pop('id', uuid4().hex)
    return {'key': f'{kind}#{identifier}', 'kind': kind, 'id': identifier,
            'createdAt': datetime.now(timezone.utc).isoformat(), **fields}


def text(data, name, limit=150, required=True):
    value = data.get(name, '')
    if not isinstance(value, str) or len(value.strip()) > limit or (required and not value.strip()):
        raise Problem(400, f'{name} must be text between {int(required)} and {limit} characters.')
    return value.strip()


def integer(data, name, minimum=1, maximum=10000):
    value = data.get(name)
    if isinstance(value, bool) or not isinstance(value, (int, Decimal)) or not minimum <= value <= maximum or int(value) != value:
        raise Problem(400, f'{name} must be a whole number between {minimum} and {maximum}.')
    return int(value)


def category(data):
    value = text(data, 'category')
    if value not in CATEGORIES:
        raise Problem(400, 'Select a supported assistance category.')
    return value


def timestamp(data, name):
    try:
        value = datetime.fromisoformat(text(data, name, 40))
        if value.tzinfo is None:
            raise ValueError()
    except ValueError as exc:
        raise Problem(400, f'{name} must include a date, time and time zone.') from exc
    return value.astimezone(timezone.utc).isoformat()


def optional_timestamp(data, name):
    value = data.get(name)
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    return timestamp(data, name)


def coordinates(data):
    values = []
    for name, limit in [('latitude', 90), ('longitude', 180)]:
        try:
            value = Decimal(str(data[name]))
        except (KeyError, InvalidOperation) as exc:
            raise Problem(400, 'Provide a valid location with latitude and longitude.') from exc
        if not value.is_finite() or abs(value) > limit:
            raise Problem(400, f'{name} is out of range.')
        values.append(value.quantize(Decimal('0.000001')))
    return dict(zip(('latitude', 'longitude'), values))


def location(data):
    if not isinstance(data.get('location'), dict):
        raise Problem(400, 'Location is required.')
    value = data['location']
    return {**coordinates(value), 'area': text(value, 'area'), 'city': text(value, 'city'),
            'state': text(value, 'state', 150, False),
            'address': text(value, 'address', 250, False), 'landmark': text(value, 'landmark', 150, False)}


def public_location(value):
    return {'area': value['area'], 'city': value['city'], **({'state': value['state']} if value.get('state') else {}),
            'latitude': round(value['latitude'], 2), 'longitude': round(value['longitude'], 2)}


def public_description(description, private_fields):
    for value in private_fields:
        if value:
            description = re.sub(re.escape(value), '[shared privately]', description, flags=re.IGNORECASE)
    description = re.sub(r'\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b', '[shared privately]',
                         description, flags=re.IGNORECASE)
    return re.sub(r'(?<!\d)\+?\d(?:[ .()-]*\d){9,14}(?!\d)', '[shared privately]', description)


def distance(first, second):
    a, b = (math.radians(float(value['latitude'])) for value in (first, second))
    difference = math.radians(float(first['longitude'] - second['longitude']))
    h = math.sin((a - b) / 2) ** 2 + math.cos(a) * math.cos(b) * math.sin(difference / 2) ** 2
    return 12742 * math.asin(math.sqrt(min(1, h)))


def request_status(line):
    if not line['total']:
        return 'quantity_needed'
    if line['delivered'] == line['total']:
        return 'fulfilled'
    if line['received'] or line['delivered']:
        return 'in_progress'
    if line['outstanding'] == 0:
        return 'fully_pledged'
    return 'partially_pledged' if line['reserved'] else 'open'


def public(record_value, *private):
    hidden = {'key', 'kind', 'revision', *private}
    return {name: value for name, value in record_value.items() if name not in hidden}
