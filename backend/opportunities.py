from datetime import datetime, timezone

from .domain import Problem, coordinates, distance, integer, location, public, record, text, timestamp


CATEGORIES = {'Blanket distribution', 'Winter clothing collection', 'Food distribution',
              'Resource sorting and packaging', 'Community assistance', 'Animal welfare',
              'Donation collection and transportation'}


def view(service, opportunity, subject=None):
    interested = subject and service.store.get(f'interest#{opportunity["id"]}:{subject}')
    result = public(opportunity)
    result['interested'] = bool(interested and interested['active'])
    if result['endsAt'] <= datetime.now(timezone.utc).isoformat():
        result['status'] = 'closed'
    return result


def discover(service, query, personalised=False):
    subject = service.user_id() if personalised else None
    city = query.get('city', '').strip().casefold()
    origin = coordinates(query) if 'latitude' in query or 'longitude' in query else None
    try:
        radius = int(query.get('radius', 10))
        if origin and not 1 <= radius <= 100:
            raise ValueError()
    except ValueError as exc:
        raise Problem(400, 'Radius must be between 1 and 100 km.') from exc
    starts = timestamp(query, 'from') if query.get('from') else ''
    ends = timestamp(query, 'until') if query.get('until') else ''
    if starts and ends and starts > ends:
        raise Problem(400, 'Choose an availability end after the start.')
    now = datetime.now(timezone.utc).isoformat()
    matches = (row for row in service.store.list('opportunity')
               if row['status'] == 'open' and row['endsAt'] > now
               and (not city or city in (row['location']['city'].casefold(), row['location']['area'].casefold()))
               and (origin is None or distance(origin, row['location']) <= radius)
               and (not query.get('category') or row['category'] == query['category'])
               and (not starts or row['startsAt'] >= starts)
               and (not ends or row['endsAt'] <= ends))
    return [view(service, row, subject) for row in sorted(matches, key=lambda row: row['startsAt'])[:150]]


def create(service, data, token):
    organisation = service.require('organisation', service.org_id())
    starts, ends = timestamp(data, 'startsAt'), timestamp(data, 'endsAt')
    if starts <= datetime.now(timezone.utc).isoformat() or ends <= starts:
        raise Problem(400, 'Set a future activity start and an end time after it.')
    category = text(data, 'category')
    if category not in CATEGORIES:
        raise Problem(400, 'Choose a supported activity category.')

    def prepare():
        row = record('opportunity', organisationId=organisation['id'], organisationName=organisation['name'],
                     title=text(data, 'title'), description=text(data, 'description', 2000), category=category,
                     location=location(data), startsAt=starts, endsAt=ends, status='open',
                     volunteersRequired=integer(data, 'volunteersRequired') if data.get('volunteersRequired') is not None else None, interestedCount=0,
                     contact=text(data, 'contact', 250), requirements=text(data, 'requirements', 400, False))
        return [(row, None)], {'id': row['id']}

    result = service.mutate('opportunity', token, data, prepare)
    return view(service, service.require('opportunity', result['id']), service.user_id())


def interest(service, identifier, data, token):
    subject = service.user_id()
    interest_id = f'{identifier}:{subject}'
    active = data.get('interested')
    if not isinstance(active, bool):
        raise Problem(400, 'Specify whether you are interested.')

    def prepare():
        opportunity = service.require('opportunity', identifier)
        if opportunity['status'] != 'open' or opportunity['startsAt'] <= datetime.now(timezone.utc).isoformat():
            raise Problem(409, 'This activity is no longer accepting interest.')
        old = service.store.get('interest#' + interest_id)
        adjustment = int(active) - int(bool(old and old['active']))
        row = {**old, 'active': active} if old else record('interest', id=interest_id, active=active,
                                                            opportunityId=identifier, userId=subject)
        updated = {**opportunity, 'interestedCount': opportunity['interestedCount'] + adjustment}
        return [(updated, opportunity), (row, old)], {'id': identifier}

    service.mutate('interest:' + identifier, token, data, prepare)
    return view(service, service.require('opportunity', identifier), subject)
