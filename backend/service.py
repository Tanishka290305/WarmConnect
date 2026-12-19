import hashlib
import json
import re
from datetime import datetime, timezone
from decimal import Decimal

from .domain import (MAX_ITEMS, Problem, category, coordinates, distance, integer, location, optional_timestamp, public,
                     public_description, public_location, record, request_status, text, timestamp)
from .storage import WriteConflict, json_value
from .insights import grouping, impact
from .weather import Weather, exposure, priority
from .import media


def unspecified(item):
    # Older records kept an unknown quantity as a total of zero.
    return bool(item.get('quantityUnspecified')) or not item['total']


def open_to_help(request):
    # Browse lists hide requests nobody can help with any more: every item is fully pledged or delivered.
    # Items whose quantity the reporter has not given yet still count as open.
    return any(item['outstanding'] > 0 or not item['total'] for item in request['items'])


class Community:
    def __init__(self, store, user=None, *, include_photo_urls=True):
        self.store = store
        self.user = user or {}
        self.include_photo_urls = include_photo_urls
        self.weather = Weather(store)

    def groups(self, query):
        self.org_id()
        return grouping(self.store, query, self.weather)

    def impact(self, query):
        return impact(self.store, query)

    def forecast(self, query):
        return self.weather.read(coordinates(query), fetch=True)

    def user_id(self):
        if not self.user.get('sub'):
            raise Problem(401, 'Sign in to continue.')
        return self.user['sub']

    def org_id(self):
        user_id = self.user_id()
        membership = self.store.get('membership#' + user_id)
        if not membership:
            raise Problem(403, 'An organisation account is required.')
        return membership['organisationId']

    def require(self, kind, identifier):
        value = self.store.get(f'{kind}#{identifier}')
        if not value:
            raise Problem(404, f'{kind.capitalize()} was not found.')
        return value

    def mutate(self, action, token, data, prepare):
        owner = self.user_id()
        if not token or not 8 <= len(token) <= 100:
            raise Problem(400, 'An Idempotency-Key header is required.')
        digest = hashlib.sha256(f'{owner}\0{action}\0{token}'.encode()).hexdigest()
        payload = hashlib.sha256(json.dumps(data, default=json_value, sort_keys=True).encode()).hexdigest()
        operation_key = 'operation#' + digest
        def saved_result():
            previous = self.store.get(operation_key)
            if previous:
                if previous['payload'] != payload:
                    raise Problem(409, 'This operation key was already used with different details.')
                return previous['result']

        for _ in range(5):
            previous = saved_result()
            if previous is not None:
                return previous
            try:
                changes, response, *checks = prepare()
            except Problem:
                previous = saved_result()
                if previous is not None:
                    return previous
                raise
            operation = record('operation', id=digest, payload=payload, result=response)
            try:
                self.store.write([*changes, (operation, None)], checks[0] if checks else ())
                return response
            except WriteConflict:
                continue
        raise Problem(409, 'The record changed. Refresh it and retry.')

    def profile(self):
        owner = self.user_id()
        value = self.store.get('profile#' + owner)
        if value is None:
            value = self.profile_record(owner)
            if value['email']:
                try:
                    self.store.write([(value, None)])
                except WriteConflict:
                    value = self.store.get('profile#' + owner) or value
        elif not value.get('email') and self.user.get('email'):
            refreshed = {**value, 'email': self.user['email']}
            try:
                self.store.write([(refreshed, value)])
                value = refreshed
            except WriteConflict:
                value = self.store.get('profile#' + owner) or value
        membership = self.store.get('membership#' + owner)
        result = {**public(value, 'photoKey'), 'organisationId': membership['organisationId'] if membership else None}
        if value.get('photoKey'):
            result['photoUrl'] = media.photo_url(value['photoKey'])
        return result

    def profile_record(self, owner):
        return record('profile', id=owner, name=self.user.get('name', ''), email=self.user.get('email', ''),
                      state='', city='', phone='', preferences={}, saved=[])

    def update_profile(self, data, token):
        owner = self.user_id()

        def prepare():
            old = self.store.get('profile#' + owner)
            value = old or self.profile_record(owner)
            value = value.copy()
            if not value['email'] and self.user.get('email'):
                value['email'] = self.user['email']
            for name in ('name', 'state', 'city', 'phone'):
                if name in data:
                    value[name] = text(data, name, 100, name in {'name', 'city'})
            if 'photoKey' in data:
                photo = text(data, 'photoKey', 170, False)
                if photo:
                    media.verify_upload(photo, owner, 'photos', media.IMAGE_FORMATS, media.PHOTO_MAX)
                    value['photoKey'] = photo
                else:
                    value.pop('photoKey', None)
            if 'preferences' in data:
                preferences = data['preferences']
                if not isinstance(preferences, dict):
                    raise Problem(400, 'Preferences must be an object.')
                options = {'language': {'English', 'Hindi'},
                           'radius': {'All', 'Whole city', '1 km', '2 km', '5 km', '10 km', '20 km', '25 km', '50 km', '100 km'},
                           'voice': {'Hindi + English', 'English', 'Hindi'}}
                for key, setting in preferences.items():
                    if key in options and (not isinstance(setting, str) or setting not in options[key]):
                        raise Problem(400, 'Unsupported preference.')
                    if key not in options and (key not in {'nearby', 'messages', 'rewards'} or not isinstance(setting, bool)):
                        raise Problem(400, 'Unsupported preference.')
                value['preferences'] = {**value['preferences'], **preferences}
            if 'savedRequest' in data:
                identifier = text(data, 'savedRequest', 64)
                self.require('request', identifier)
                if not isinstance(data.get('save'), bool):
                    raise Problem(400, 'Specify whether to save this request.')
                current = [item for item in value['saved'] if item != identifier]
                value['saved'] = ([identifier] + current[:249]) if data['save'] else current
            return [(value, old)], public(value, 'photoKey')

        self.mutate('profile', token, data, prepare)
        return self.profile()

    def create_request(self, data, token):
        reporter = self.user_id()

        def prepare():
            organisation = self.organisation_for_user()
            beneficiary = 'Organisation or community' if organisation else text(data, 'beneficiary', 40)
            if beneficiary not in {'Myself', 'Someone else', 'Animal', 'Organisation or community', 'My family'}:
                raise Problem(400, 'Select a supported beneficiary.')
            lines = data.get('items')
            if not isinstance(lines, list) or not 1 <= len(lines) <= MAX_ITEMS or any(not isinstance(line, dict) for line in lines):
                raise Problem(400, f'Provide between 1 and {MAX_ITEMS} resource items.')
            if organisation:
                member_profile = self.store.get('profile#' + reporter) or {}
                registered = self.require('organisation', organisation)
                registered_location = registered.get('location') or {}
                city = (member_profile.get('city') or registered_location.get('city') or registered.get('city') or '').strip()
                if not city:
                    raise Problem(400, 'Add your organisation’s city in your profile before publishing a request.')
                if registered_location.get('city', '').casefold() == city.casefold():
                    loc = location({'location': registered_location})
                    supplied_location = data.get('location')
                    supplied_state = text(supplied_location, 'state', 150, False) if isinstance(supplied_location, dict) else ''
                    loc['state'] = member_profile.get('state') or loc['state'] or supplied_state
                else:
                    loc = location(data)
                    if loc['city'].casefold() != city.casefold():
                        raise Problem(400, 'Use your organisation’s saved profile city for this request.')
                    loc.update(area=city, city=city, state=member_profile.get('state') or loc['state'], address='', landmark='')
            else:
                loc = location(data)
            request = record('request', reporterId=reporter, beneficiary=beneficiary,
                             description=text(data, 'description', 2000), location=loc,
                             requiredBy=optional_timestamp(data, 'requiredBy'), availability=text(data, 'availability', 250, False),
                             contact=text(data, 'contact', 250), shelter=text(data, 'shelter', 250, False),
                             additionalInfo=text(data, 'additionalInfo', 1000, False),
                             urgent=data.get('urgent') is True, organisationId=organisation,
                             beneficiaryCount=integer(data, 'beneficiaryCount') if data.get('beneficiaryCount') is not None else None)
            photo = text(data, 'photoKey', 170, False)
            if photo:
                media.verify_upload(photo, reporter, 'photos', media.IMAGE_FORMATS, media.PHOTO_MAX)
                request['photoKey'] = photo
                request['photoPublic'] = data.get('photoPublic') is True
            items = []
            for line in lines:
                # Without a quantity the item is one unit of help: it is either still needed or done.
                unspecified = line.get('quantity') is None
                total = 1 if unspecified else integer(line, 'quantity')
                items.append(record('item', requestId=request['id'], category=category(line),
                                    name=text(line, 'name'), specifications=text(line, 'specifications', 300, False),
                                    total=total, outstanding=total, reserved=0, received=0, delivered=0,
                                    quantityUnspecified=unspecified))
            request['itemIds'] = [line['id'] for line in items]
            fingerprint = [reporter, request['createdAt'][:10], beneficiary, request['description'].casefold(),
                           loc['area'].casefold(), loc['city'].casefold(),
                           sorted((item['category'], item['name'].casefold(), item['total']) for item in items)]
            digest = hashlib.sha256(json.dumps(fingerprint).encode()).hexdigest()
            duplicate = self.store.get('duplicate#' + digest)
            if duplicate:
                raise Problem(409, 'A matching request was already posted today.', requestId=duplicate['requestId'])
            request['priority'] = priority(request, self.weather.read(public_location(loc), fetch=True))
            marker = record('duplicate', id=digest, requestId=request['id'])
            return [(request, None), (marker, None), *((item, None) for item in items)], {'id': request['id']}

        result = self.mutate('request', token, data, prepare)
        return self.get_request(result['id'])

    def request_view(self, request, items=None, include_weather=False):
        values = items if items is not None else [self.require('item', identifier) for identifier in request['itemIds']]
        value = public(request, 'itemIds', 'contact', 'availability', 'reporterId', 'location', 'photoKey', 'photoPublic')
        value['hasPhoto'] = bool(request.get('photoKey'))
        if self.include_photo_urls and request.get('photoKey') and (request.get('photoPublic') or request['reporterId'] == self.user.get('sub')):
            value['photoUrl'] = media.photo_url(request['photoKey'])
        value['location'] = public_location(request['location'])
        forecast = self.weather.read(value['location'], fetch=include_weather) if include_weather else None
        value['priority'] = priority(request, forecast) if include_weather else request.get('priority', priority(request, None))
        if include_weather:
            value['weather'] = forecast
        value['description'] = public_description(request['description'],
                                                  (request['contact'], request['location']['address']))
        value['additionalInfo'] = public_description(request.get('additionalInfo', ''),
                                                     (request['contact'], request['location']['address']))
        value['mine'] = request['reporterId'] == self.user.get('sub')
        value['items'] = [{**public(item), 'status': request_status(item), 'quantityUnspecified': unspecified(item)}
                          for item in values]
        value['fulfilled'] = all(item['status'] == 'fulfilled' for item in value['items'])
        return value

    def get_request(self, identifier):
        request = self.require('request', identifier)
        value = self.request_view(request, include_weather=True)
        contact = request.get('contact', '')
        if self.user.get('sub') and re.fullmatch(r'\+?[0-9][0-9 ().-]*', contact):
            if 7 <= len(re.sub(r'\D', '', contact)) <= 15:
                value['contactPhone'] = contact
        return value

    def request_photo(self, identifier):
        self.coordination(identifier)
        request = self.require('request', identifier)
        if not request.get('photoKey'):
            raise Problem(404, 'This request has no photo.')
        return {'url': media.photo_url(request['photoKey'])}

    def nearby_requests(self, query):
        if 'latitude' in query or 'longitude' in query:
            return self.requests(query)
        city = query.get('city', '').strip()
        if not city and self.user.get('sub'):
            profile = self.store.get('profile#' + self.user['sub']) or {}
            city = profile.get('city', '').strip()
        if city:
            return self.requests({**query, 'city': city})
        return []

    def requests(self, query):
        origin = coordinates(query) if 'latitude' in query or 'longitude' in query else None
        owner = self.user_id() if query.get('mine') == 'true' else None
        try:
            radius = None if query.get('radius') == 'all' else int(query.get('radius', 10))
            if radius is not None and not 1 <= radius <= 100:
                raise ValueError()
        except (ValueError, TypeError) as exc:
            raise Problem(400, 'Radius must be between 1 and 100 km.') from exc
        grouped = {}
        for item in self.store.list('item'):
            grouped.setdefault(item['requestId'], {})[item['id']] = item
        result = []
        priorities = {'urgent': 0, 'high': 1, 'normal': 2}
        for request in self.store.list('request'):
            if owner and request['reporterId'] != owner:
                continue
            if query.get('city') and request['location']['city'].casefold() != query['city'].strip().casefold():
                continue
            km = distance(origin, public_location(request['location'])) if origin else None
            items = grouped.get(request['id'], {})
            value = self.request_view(request, [items[item_id] if item_id in items else self.require('item', item_id)
                                                for item_id in request['itemIds']])
            if query.get('active') == 'true' and value['fulfilled']:
                continue
            if km is not None and radius is not None and km > radius:
                continue
            if query.get('category') and not any(item['category'] == query['category'] for item in value['items']):
                continue
            if query.get('priority') and value['priority'] != query['priority']:
                continue
            if query.get('beneficiary') in {'animal', 'human'} and (request['beneficiary'] == 'Animal') != (query['beneficiary'] == 'animal'):
                continue
            if query.get('outstanding') == 'true' and not any(item['outstanding'] for item in value['items']):
                continue
            if query.get('open') == 'true' and not open_to_help(value):
                continue
            result.append({**value, 'distance': round(km, 1) if km is not None else None})
        return sorted(result, key=lambda row: (row['distance'] or 0, priorities[row['priority']],
                                               not row.get('requiredBy'), row.get('requiredBy') or row['createdAt']))[:150]

    def edit_request(self, identifier, data, token):
        owner = self.user_id()

        def prepare():
            old = self.require('request', identifier)
            if old['reporterId'] != owner:
                raise Problem(403, 'Only the reporter can edit this request.')
            value = old.copy()
            for name, length in [('description', 2000), ('availability', 250), ('contact', 250), ('shelter', 250), ('additionalInfo', 1000)]:
                if name in data:
                    value[name] = text(data, name, length, name in {'description', 'contact'})
            if 'requiredBy' in data:
                value['requiredBy'] = optional_timestamp(data, 'requiredBy')
            if 'beneficiaryCount' in data:
                value['beneficiaryCount'] = integer(data, 'beneficiaryCount') if data['beneficiaryCount'] is not None else None
            if 'urgent' in data:
                value['urgent'] = data['urgent'] is True
            if {'requiredBy', 'urgent', 'shelter'} & data.keys():
                value['priority'] = priority(value, self.weather.read(public_location(value['location'])))
            changes = [(value, old)]
            if 'itemId' in data:
                item = self.require('item', text(data, 'itemId', 64))
                if item['requestId'] != identifier:
                    raise Problem(404, 'Resource item was not found on this request.')
                total = integer(data, 'quantity')
                if total < item['reserved'] + item['delivered']:
                    raise Problem(409, 'Quantity cannot fall below amounts already committed or delivered.')
                changes.append(({**item, 'total': total, 'outstanding': total - item['reserved'] - item['delivered'],
                                 'quantityUnspecified': False}, item))
            return changes, {'id': identifier}

        self.mutate('edit-request:' + identifier, token, data, prepare)
        return self.get_request(identifier)

    def create_offer(self, data, token):
        donor = self.user_id()

        def prepare():
            inputs = data.get('items', [data])
            if not isinstance(inputs, list) or not 1 <= len(inputs) <= MAX_ITEMS or any(not isinstance(item, dict) for item in inputs):
                raise Problem(400, f'Provide between 1 and {MAX_ITEMS} donation items.')
            loc = location(data)
            available_from = optional_timestamp(data, 'availableFrom')
            available_until = optional_timestamp(data, 'availableUntil')
            if available_from and available_until and available_from >= available_until:
                raise Problem(400, 'Availability must end after it starts.')
            delivery = text(data, 'delivery', 20) if 'delivery' in data else 'pickup'
            if delivery not in {'personal', 'drop_off', 'pickup'}:
                raise Problem(400, 'Select a delivery preference.')
            organisation_id = text(data, 'organisationId', 64, False)
            if delivery == 'drop_off' and not organisation_id:
                raise Problem(400, 'Choose a participating organisation for drop-off.')
            if organisation_id:
                if delivery == 'personal':
                    raise Problem(400, 'Choose pickup or drop-off to donate to an organisation.')
                self.require('organisation', organisation_id)
            batch = record('offerBatch', donorId=donor)
            contact = text(data, 'contact', 250)
            photo = text(data, 'photoKey', 170, False)
            if photo:
                media.verify_upload(photo, donor, 'photos', media.IMAGE_FORMATS, media.PHOTO_MAX)
            offers = []
            for item in inputs:
                total = integer(item, 'quantity') if item.get('quantity') is not None else 0
                condition = text(item, 'condition', 40, False) or None
                if condition and condition not in {'New', 'Gently used'}:
                    raise Problem(400, 'Select a supported item condition.')
                offers.append(record('offer', batchId=batch['id'], donorId=donor, total=total, available=total, delivered=0,
                                     condition=condition, category=category(item), name=text(item, 'name'),
                                     specifications=text(item, 'specifications', 300, False), location=loc,
                                     availableFrom=available_from, availableUntil=available_until,
                                     instructions=text(data, 'instructions', 400, False),
                                     contact=contact, delivery=delivery,
                                     organisationId=organisation_id or None, status='listed', photoKey=photo))
            batch['offerIds'] = [offer['id'] for offer in offers]
            return [(batch, None), *((offer, None) for offer in offers)], {'ids': batch['offerIds']}

        result = self.mutate('offer', token, data, prepare)
        return {'offers': [self.offer_view(self.require('offer', identifier)) for identifier in result['ids']]}

    def organisation_for_user(self):
        subject = self.user.get('sub')
        membership = self.store.get('membership#' + subject) if subject else None
        return membership['organisationId'] if membership else None

    def can_view_collection(self, offer):
        if offer['donorId'] == self.user.get('sub'):
            return True
        organisation = self.organisation_for_user()
        return bool(organisation and (offer['organisationId'] == organisation or
                    (offer['organisationId'] is None and offer['delivery'] != 'personal')))

    def offer_view(self, offer):
        own = offer['donorId'] == self.user.get('sub')
        value = public(offer, 'donorId', 'location', 'contact', 'instructions', 'photoKey',
                       'messageAt', 'lastMessage', 'lastSender')
        value['location'] = public_location(offer['location'])
        value['mine'] = own
        if self.can_view_collection(offer):
            value.update(location=offer['location'], contact=offer.get('contact', ''), instructions=offer.get('instructions', ''),
                         hasPhoto=bool(offer.get('photoKey')))
        return value

    def offer_photo(self, identifier):
        offer = self.require('offer', identifier)
        self.user_id()
        if not self.can_view_collection(offer):
            raise Problem(403, 'Only the donor or an eligible organisation can view this donation photo.')
        if not offer.get('photoKey'):
            raise Problem(404, 'This offer has no photo.')
        return {'url': media.photo_url(offer['photoKey'])}

    def offers(self, query):
        own = query.get('mine') == 'true'
        subject = self.user_id()
        org = self.org_id() if not own else None
        rows = [self.offer_view(offer) for offer in self.store.list('offer')
                if (offer['donorId'] == subject if own else offer['organisationId'] in (None, org))]
        return sorted(rows, key=lambda row: row['createdAt'], reverse=True)[:150]

    def nearby_offers(self, query):
        origin = coordinates(query) if 'latitude' in query or 'longitude' in query else None
        try:
            radius = None if query.get('radius') == 'all' else int(query.get('radius', 10))
            if radius is not None and not 1 <= radius <= 100:
                raise ValueError()
        except (ValueError, TypeError) as exc:
            raise Problem(400, 'Radius must be between 1 and 100 km.') from exc
        rows = []
        for offer in self.store.list('offer'):
            if (not offer['available'] or offer['status'] != 'listed'
                    or (offer.get('availableUntil') and offer['availableUntil'] < datetime.now(timezone.utc).isoformat())):
                continue
            loc = public_location(offer['location'])
            if query.get('city') and loc['city'].casefold() != query['city'].strip().casefold():
                continue
            if (query.get('category') and query['category'] != offer['category']) or (origin and radius is not None and distance(origin, loc) > radius):
                continue
            rows.append({**{key: offer[key] for key in ('id', 'name', 'category', 'available')}, 'location': loc})
        return sorted(rows, key=lambda row: row['id'])[:150]

    def view_offer(self, identifier):
        offer = self.require('offer', identifier)
        subject = self.user_id()
        org = self.organisation_for_user()
        if offer['donorId'] != subject and not (org and offer['organisationId'] in (None, org)):
            raise Problem(404, 'Offer was not found.')
        return self.offer_view(offer)

    @staticmethod
    def compatible(offer, item, request):
        now = datetime.now(timezone.utc).isoformat()
        collected = offer['delivery'] != 'personal' and offer['status'] == 'collected'
        deadline = request.get('requiredBy')
        if offer['category'] != item['category'] or (deadline and deadline < now):
            return False
        if not collected and ((offer.get('availableUntil') and offer['availableUntil'] < now)
                              or (deadline and offer.get('availableFrom') and offer['availableFrom'] > deadline)):
            return False
        if offer['location']['city'].casefold() != request['location']['city'].casefold():
            return False
        def normalise(value):
            return ' '.join(value.casefold().split())

        if offer['category'] in {'Clothes', 'Animal bedding', 'Food', 'Shelter'}:
            requested_name = normalise(item['name'])
            general_request = item['category'] in {'Food', 'Clothes'} and requested_name == normalise(item['category'])
            if not general_request and normalise(offer['name']) != requested_name:
                return False
        if item['specifications'] and normalise(item['specifications']) != normalise(offer['specifications']):
            return False
        return True

    def matches(self, identifier):
        offer = self.require('offer', identifier)
        self.authorise_offer(offer)
        ranked = []
        now = datetime.now(timezone.utc)
        requests = {request['id']: request for request in self.store.list('request')}
        self.weather.read(public_location(offer['location']), fetch=True)
        for item in self.store.list('item'):
            request = requests.get(item['requestId'])
            if (not request or request['reporterId'] == offer['donorId'] or not item['outstanding'] or unspecified(item)
                    or not self.compatible(offer, item, request)):
                continue
            if offer['organisationId'] and request['organisationId'] not in (None, offer['organisationId']):
                continue
            km = distance(public_location(offer['location']), public_location(request['location']))
            wait = min(1, max(0, (now - datetime.fromisoformat(request['createdAt'])).total_seconds() / 604800))
            weather = self.weather.read(public_location(request['location']))
            weather_score = exposure(request, weather)
            suggested = priority(request, weather)
            urgency = {'urgent': 1, 'high': .65, 'normal': 0}[suggested]
            score = .40 * urgency + .25 * max(0, 1 - km / 25) + .20 * weather_score + .15 * wait
            reasons = ['Compatible resource', f'{km:.1f} km from offer']
            if suggested != 'normal':
                reasons.append(f'{suggested.capitalize()} priority')
            if weather_score >= .5:
                reasons.append('Weather exposure')
            ranked.append((score, km, item, request, reasons))
        remaining = offer['available']
        results = []
        for _, km, item, request, reasons in sorted(ranked, key=lambda row: (-row[0], row[1], row[2]['id'])):
            amount = int(min(remaining, item['outstanding']))
            results.append({'itemId': item['id'], 'requestId': request['id'], 'name': item['name'],
                            'category': item['category'], 'area': request['location']['area'],
                            'outstanding': item['outstanding'], 'quantity': amount, 'distance': round(km, 1),
                            'reasons': reasons})
            remaining -= amount
        return results[:100]

    def authorise_offer(self, offer):
        owner = self.user_id()
        organisation = self.organisation_for_user()
        if offer['donorId'] != owner and (not organisation or offer['organisationId'] != organisation):
            raise Problem(403, 'Only the donor or assigned organisation can manage this offer.')

    def update_offer(self, identifier, data, token):
        if 'status' not in data:
            return self.edit_offer(identifier, data, token)
        org = self.org_id()
        step = text(data, 'status', 24)

        def prepare():
            old = self.require('offer', identifier)
            if old['organisationId'] not in (None, org):
                raise Problem(409, 'Another organisation has accepted this offer.')
            allowed = {'accepted': {'listed'}, 'scheduled': {'accepted', 'listed'}, 'collected': {'scheduled'}}
            if step not in allowed or old['status'] not in allowed[step] or old['delivery'] == 'personal':
                raise Problem(409, 'This pickup status is unavailable.')
            value = {**old, 'organisationId': org, 'status': step}
            return [(value, old)], {'id': identifier}

        self.mutate('offer-update:' + identifier, token, data, prepare)
        return self.offer_view(self.require('offer', identifier))

    def edit_offer(self, identifier, data, token):
        donor = self.user_id()

        def prepare():
            old = self.require('offer', identifier)
            if old['donorId'] != donor:
                raise Problem(403, 'Only the donor can edit this donation.')
            if old['status'] not in {'listed', 'accepted', 'scheduled'}:
                raise Problem(409, 'This donation has already been collected or delivered.')
            allowed = {'contact', 'instructions', 'quantity', 'category', 'name', 'location'}
            if not data or data.keys() - allowed:
                raise Problem(400, 'Provide editable donation details.')
            value = old.copy()
            if 'contact' in data or not old.get('contact'):
                value['contact'] = text(data, 'contact', 250)
            if 'instructions' in data:
                value['instructions'] = text(data, 'instructions', 400, False)

            if data.keys() & {'quantity', 'category', 'name', 'location'}:
                if old['status'] != 'listed':
                    raise Problem(409, 'Supplies and pickup location can only be changed before acceptance or scheduling.')
                committed = old['total'] - old['available']
                if 'quantity' in data:
                    total = integer(data, 'quantity')
                    if total < committed:
                        raise Problem(409, 'Quantity cannot be lower than the number already committed.')
                    value.update(total=total, available=total - committed)
                if data.keys() & {'category', 'name', 'location'}:
                    if committed:
                        raise Problem(409, 'Resource and location cannot change after supplies have been committed.')
                    if 'category' in data:
                        value['category'] = category(data)
                    if 'name' in data:
                        value['name'] = text(data, 'name')
                    if 'location' in data:
                        value['location'] = location(data)
            return [(value, old)], {'id': identifier}

        self.mutate('offer-edit:' + identifier, token, data, prepare)
        return self.offer_view(self.require('offer', identifier))

    def adopt(self, identifier, data, token):
        org = self.org_id()

        def prepare():
            old = self.require('request', identifier)
            if old['organisationId'] not in (None, org):
                raise Problem(409, 'Another organisation is coordinating this request.')
            return [({**old, 'organisationId': org}, old)], {'id': identifier}

        self.mutate('adopt:' + identifier, token, data, prepare)
        return self.get_request(identifier)

    def create_allocations(self, data, token):
        subject = self.user_id()
        offer_id = text(data, 'offerId', 64, False)
        delivery_time = timestamp(data, 'deliveryTime') if offer_id else optional_timestamp(data, 'deliveryTime')
        plans = data.get('allocations', [data])
        if (not isinstance(plans, list) or not 1 <= len(plans) <= MAX_ITEMS
                or any(not isinstance(plan, dict) for plan in plans)):
            raise Problem(400, f'Provide between 1 and {MAX_ITEMS} allocations.')
        quantities = {}
        for plan in plans:
            identifier = text(plan, 'itemId', 64)
            if identifier in quantities:
                raise Problem(400, 'Each resource item may be allocated once per submission.')
            quantities[identifier] = integer(plan, 'quantity')

        def prepare():
            offer = self.require('offer', offer_id) if offer_id else None
            donor = offer['donorId'] if offer else subject
            changes, allocations, requests = [], [], {}
            if offer:
                self.authorise_offer(offer)
                if offer['available'] < sum(quantities.values()):
                    raise Problem(409, 'The offer has fewer items available.', offerAvailable=offer['available'])
                if offer['delivery'] == 'personal' and ((offer.get('availableFrom') and delivery_time < offer['availableFrom'])
                                                        or (offer.get('availableUntil') and delivery_time > offer['availableUntil'])):
                    raise Problem(400, 'Choose a delivery time in the offer availability window.')
                changes.append(({**offer, 'available': offer['available'] - sum(quantities.values())}, offer))
            for identifier, quantity in quantities.items():
                line = self.require('item', identifier)
                if line['requestId'] not in requests:
                    requests[line['requestId']] = self.require('request', line['requestId'])
                request = requests[line['requestId']]
                if request['reporterId'] == donor:
                    raise Problem(403, 'You cannot pledge to your own request.')
                if quantity > line['outstanding']:
                    raise Problem(409, 'Fewer items are available to pledge. Review the updated quantity.',
                                  itemId=identifier, outstanding=line['outstanding'])
                if delivery_time and request.get('requiredBy') and delivery_time > request['requiredBy']:
                    raise Problem(400, 'Choose a delivery time before the request deadline.')
                if offer and not self.compatible(offer, line, request):
                    raise Problem(409, 'The offer is incompatible with this request.')
                assigned = offer['organisationId'] if offer else None
                if assigned and request['organisationId'] not in (None, assigned):
                    raise Problem(409, 'This request is coordinated by another organisation.')
                received = quantity if offer and assigned and offer['status'] == 'collected' else 0
                allocation = record('allocation', itemId=identifier, requestId=request['id'],
                                    offerId=offer_id or None, donorId=donor, organisationId=assigned,
                                    quantity=quantity, reserved=quantity, delivered=0, pending=0, received=received,
                                    deliveryTime=delivery_time, status='reserved', createdBy=subject)
                changed_line = {**line, 'outstanding': line['outstanding'] - quantity,
                                'reserved': line['reserved'] + quantity, 'received': line['received'] + received}
                changes.extend([(changed_line, line), (allocation, None)])
                allocations.append(allocation['id'])
            return changes, {'ids': allocations}, list(requests.values())

        result = self.mutate('allocations', token, data, prepare)
        return {'allocations': [self.get_allocation(identifier) for identifier in result['ids']]}

    def allocation_permissions(self, allocation, request, offer=None):
        subject = self.user_id()
        org = self.organisation_for_user()
        coordinating = allocation['organisationId'] or (offer and offer['organisationId']) or request['organisationId']
        donor = allocation['donorId'] == subject
        reporter = request['reporterId'] == subject
        organisation = bool(org and org == coordinating)
        pickup = bool(offer and offer['delivery'] != 'personal')
        return donor, reporter, organisation, pickup

    def allocation_view(self, allocation, request, item, offer=None):
        donor, reporter, organisation, pickup = self.allocation_permissions(allocation, request, offer)
        if not (donor or reporter or organisation):
            raise Problem(404, 'Contribution was not found.')
        available = allocation['reserved'] - allocation['pending']
        can_submit = organisation if pickup else donor or organisation
        return {**public(allocation, 'donorId', 'createdBy', 'submittedBy', 'lastSender'),
                'lastMessageMine': allocation.get('lastSender') == self.user_id(),
                'item': {'id': item['id'], 'category': item['category'], 'name': item['name'], 'total': item['total'],
                         'delivered': item['delivered'], 'outstanding': item['outstanding'],
                         'quantityUnspecified': unspecified(item)},
                'location': public_location(request['location']),
                'mine': donor, 'reporter': reporter, 'coordinator': organisation,
                'collectionStatus': offer['status'] if pickup and organisation else None,
                'collectionMethod': offer['delivery'] if pickup and organisation else None,
                'canSubmit': bool(can_submit and available and not allocation['pending'] and
                                  (not pickup or (offer['status'] == 'collected' and allocation['received']))),
                'canConfirm': bool((reporter or (organisation and allocation.get('submittedBy') != self.user_id()))
                                   and allocation['pending']),
                'canCancel': bool((donor or organisation) and available and not allocation['pending']),
                'canReceive': bool(organisation and available > allocation['received'] and
                                   (not pickup or offer['status'] == 'collected'))}

    def get_allocation(self, identifier):
        allocation = self.require('allocation', identifier)
        request = self.require('request', allocation['requestId'])
        item = self.require('item', allocation['itemId'])
        offer = self.require('offer', allocation['offerId']) if allocation['offerId'] else None
        return self.allocation_view(allocation, request, item, offer)

    def allocations(self, query):
        self.user_id()
        results = []
        requests, offers, items = {}, {}, {}
        for row in self.store.list('allocation'):
            identifier = row['requestId']
            if query.get('requestId') and query['requestId'] != identifier:
                continue
            if identifier not in requests:
                requests[identifier] = self.require('request', identifier)
            reference = row.get('offerId')
            if reference and reference not in offers:
                offers[reference] = self.require('offer', reference)
            request, offer = requests[identifier], offers.get(reference)
            if not any(self.allocation_permissions(row, request, offer)[:3]):
                continue
            item_id = row['itemId']
            if item_id not in items:
                items[item_id] = self.require('item', item_id)
            results.append(self.allocation_view(row, request, items[item_id], offer))
        return sorted(results, key=lambda row: row['createdAt'], reverse=True)[:150]

    def update_allocation(self, identifier, data, token):
        subject = self.user_id()
        action = text(data, 'action', 20)

        def prepare():
            allocation = self.require('allocation', identifier)
            request = self.require('request', allocation['requestId'])
            line = self.require('item', allocation['itemId'])
            offer = self.require('offer', allocation['offerId']) if allocation['offerId'] else None
            permissions = self.allocation_view(allocation, request, line, offer)
            pending, received = allocation['pending'], allocation['received']
            available = allocation['reserved'] - pending
            updated, item = allocation.copy(), line.copy()
            changed_offer = offer.copy() if offer else None
            delivery = None
            if action == 'submit' and permissions['canSubmit']:
                max_delivery = min(received, available) if offer and offer['delivery'] != 'personal' else available
                quantity = integer(data, 'quantity', maximum=max_delivery)
                updated.update(pending=quantity, status='awaiting_confirmation', submittedBy=subject,
                               note=text(data, 'note', 400, False))
            elif action == 'receive' and permissions['canReceive']:
                quantity = integer(data, 'quantity', maximum=available - received)
                updated['received'] += quantity
                item['received'] += quantity
            elif action == 'confirm' and permissions['canConfirm']:
                quantity = integer(data, 'quantity', maximum=pending) if 'quantity' in data else pending
                collected = min(received, quantity)
                updated.update(pending=0, confirmedAt=datetime.now(timezone.utc).isoformat())
                for row in (updated, item):
                    row['delivered'] += quantity
                    row['reserved'] -= quantity
                    row['received'] -= collected
                updated['status'] = 'delivered' if not updated['reserved'] else 'partially_delivered'
                if changed_offer:
                    changed_offer['delivered'] = changed_offer.get('delivered', 0) + quantity
                    if changed_offer['delivered'] == changed_offer['total']:
                        changed_offer['status'] = 'delivered'
                delivery = record('delivery', requestId=request['id'], allocationId=identifier, itemId=line['id'],
                                  category=line['category'], quantity=quantity, donorId=allocation['donorId'])
            elif action == 'cancel' and permissions['canCancel']:
                updated.update(reserved=0, received=0, status='cancelled')
                item['reserved'] -= available
                item['received'] -= received
                item['outstanding'] += available
                if changed_offer:
                    changed_offer['available'] += available
            elif action == 'return' and permissions['canConfirm']:
                updated.update(pending=0, status='partially_delivered' if allocation['delivered'] else 'reserved',
                               reviewNote=text(data, 'note', 400, False))
            elif action not in {'submit', 'receive', 'confirm', 'cancel', 'return'}:
                raise Problem(400, 'Unsupported contribution action.')
            else:
                raise Problem(409, 'This action is unavailable for your role or the current contribution status.')
            changes, checks = [(updated, allocation)], [request]
            if item != line:
                changes.append((item, line))
            if changed_offer != offer:
                changes.append((changed_offer, offer))
            elif offer:
                checks.append(offer)
            if delivery:
                changes.append((delivery, None))
            return changes, {'id': identifier}, checks

        self.mutate('allocation-update:' + identifier, token, data, prepare)
        return self.get_allocation(identifier)

    def coordination(self, identifier):
        subject = self.user_id()
        request = self.require('request', identifier)
        org = self.organisation_for_user()
        permitted = request['reporterId'] == subject or bool(org and request['organisationId'] == org)
        if not permitted:
            permitted = any(row['reserved'] and (row['mine'] or row['coordinator'])
                            for row in self.allocations({'requestId': identifier}))
        if not permitted:
            raise Problem(403, 'Coordination details are only shared with active participants.')
        return {'location': request['location'], 'contact': request['contact'], 'availability': request['availability']}

    def organisations(self):
        rows = []
        for organisation in self.store.list('organisation'):
            row = public(organisation, 'location')
            if organisation.get('location'):
                row['location'] = public_location(organisation['location'])
            rows.append(row)
        return rows
