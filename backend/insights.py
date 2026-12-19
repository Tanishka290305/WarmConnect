import hashlib
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from .domain import Problem, distance, public_location
from .weather import INDIA


def grouping(database, query, weather):
    try:
        radius = float(query.get('radius', 2))
        if not .1 <= radius <= 20:
            raise ValueError()
    except (ValueError, TypeError) as exc:
        raise Problem(400, 'Grouping radius must be between 0.1 and 20 km.') from exc
    city = query.get('city', '').strip().casefold()
    requests = {row['id']: row for row in database.list('request')
                if not city or row['location']['city'].casefold() == city}
    grouped = defaultdict(list)
    for item in database.list('item'):
        request = requests.get(item['requestId'])
        if not request or not item['outstanding'] or item.get('quantityUnspecified') or (query.get('category') and item['category'] != query['category']):
            continue
        grouped[item['category'], request['location']['city'].casefold()].append((request, item))
    summaries = []
    for (category, _), items in sorted(grouped.items()):
        clusters = []
        for request, item in sorted(items, key=lambda pair: (pair[0]['createdAt'], pair[0]['id'], pair[1]['id'])):
            loc = request['location']
            candidates = [(distance(loc, group['anchor']), index) for index, group in enumerate(clusters)]
            closest = min(candidates, default=None)
            if closest and closest[0] <= radius:
                group = clusters[closest[1]]
            else:
                group = {'anchor': loc, 'localities': set(), 'withRequests': set(), 'outstanding': 0,
                         'coordinates': [], 'firstRequest': request['id']}
                clusters.append(group)
            group['localities'].add(loc['area'])
            group['withRequests'].add(request['id'])
            group['outstanding'] += item['outstanding']
            group['coordinates'].append(loc)
        for group in clusters:
            locations = group['coordinates']
            average = {key: sum((loc[key] for loc in locations), Decimal(0)) / len(locations)
                       for key in ('latitude', 'longitude')}
            center = public_location({**average, 'area': group['anchor']['area'], 'city': group['anchor']['city']})
            forecast = weather.read(center)
            summaries.append({**center, 'category': category, 'requestCount': len(group['withRequests']),
                              'requestIds': sorted(group['withRequests']), 'outstanding': group['outstanding'],
                              'radius': radius, 'id': hashlib.sha256(
                                  f'{category}:{group["firstRequest"]}'.encode()).hexdigest()[:24],
                              'forecastMinimum': forecast['forecastMinimum'] if forecast else None})
    return sorted(summaries, key=lambda row: (-row['outstanding'], -row['requestCount'], row['id']))


def impact_period(period, now):
    midnight = now.astimezone(INDIA).replace(hour=0, minute=0, second=0, microsecond=0)
    if period == 'week':
        return [(midnight - timedelta(days=offset), midnight - timedelta(days=offset - 1),
                 (midnight - timedelta(days=offset)).strftime('%a')) for offset in range(6, -1, -1)]
    if period != 'winter':
        raise Problem(400, 'Impact period must be week or winter.')
    start_year = midnight.year if midnight.month >= 11 else midnight.year - 1
    boundaries = [datetime(year, month, 1, tzinfo=INDIA) for year, month in
                  ((start_year, 11), (start_year, 12), (start_year + 1, 1), (start_year + 1, 2), (start_year + 1, 3))]
    return [(start, end, start.strftime('%b')) for start, end in zip(boundaries, boundaries[1:])]


def impact(database, query):
    city = query.get('city', '').strip().casefold()
    periods = impact_period(query.get('period', 'winter'), datetime.now(timezone.utc))

    def in_period(value):
        return periods[0][0] <= datetime.fromisoformat(value) < periods[-1][1]

    requests = {row['id']: row for row in database.list('request')
                if not city or row['location']['city'].casefold() == city}
    lines = defaultdict(list)
    for row in database.list('item'):
        if row['requestId'] in requests:
            lines[row['requestId']].append(row)
    deliveries = [row for row in database.list('delivery') if row['requestId'] in requests]
    last_delivery = {}
    for delivery in deliveries:
        identifier = delivery['requestId']
        last_delivery[identifier] = max(last_delivery.get(identifier, ''), delivery['createdAt'])
    fulfilled = {identifier: instant for identifier, instant in last_delivery.items()
                 if lines[identifier] and all(item['total'] and item['delivered'] == item['total'] for item in lines[identifier])}
    completed = [requests[identifier] for identifier, instant in fulfilled.items() if in_period(instant)]
    delivered = [row for row in deliveries if in_period(row['createdAt'])]
    animal_cases = [row for row in completed if row['beneficiary'] == 'Animal']
    activities = [row for row in database.list('opportunity') if row['status'] != 'cancelled'
                  and (not city or row['location']['city'].casefold() == city) and in_period(row['startsAt'])]
    return {
        'requestsSubmitted': sum(in_period(row['createdAt']) for row in requests.values()),
        'requestsFulfilled': len(completed),
        'resourcesDistributed': sum(row['quantity'] for row in delivered),
        'outstanding': sum(item['total'] - item['delivered'] for items in lines.values() for item in items),
        'organisationActivities': len(activities),
        'animalCasesCompleted': len(animal_cases),
        'contributors': len({row['donorId'] for row in delivered}),
        'peopleHelped': sum(row.get('beneficiaryCount') or 0 for row in completed if row['beneficiary'] != 'Animal'),
        'animalsHelped': sum(row.get('beneficiaryCount') or 0 for row in animal_cases),
        'blanketsGiven': sum(row['quantity'] for row in delivered if row['category'] == 'Blankets'),
        'mealsShared': sum(row['quantity'] for row in delivered if row['category'] == 'Food'),
        'series': [{'label': label, 'value': sum(start <= datetime.fromisoformat(value) < end
                                                for value in fulfilled.values())}
                   for start, end, label in periods],
    }


def contribution_summary(service):
    subject = service.user_id()
    deliveries = [row for row in service.store.list('delivery') if row.get('donorId') == subject]
    quantities = defaultdict(int)
    for delivery in deliveries:
        quantities[delivery['category']] += delivery['quantity']
    requests = {row['requestId'] for row in deliveries}
    reported = sum(row.get('reporterId') == subject and row.get('beneficiary') != 'Myself'
                   for row in service.store.list('request'))
    total = sum(quantities.values())
    badges = []
    if total:
        badges.append('First Spark')
    if quantities['Animal bedding'] or quantities['Animal assistance']:
        badges.append('Paw Protector')
    if len(requests) >= 3:
        badges.append('Helping Hands')
    if quantities['Blankets'] >= 10:
        badges.append('Blanket Hero')
    if reported:
        badges.append('Community Reporter')
    if quantities['Food'] >= 5:
        badges.append('Meal Sharer')
    if total >= 25:
        badges.append('Warmth Champion')
    profile = service.profile()
    return {'points': total * 10, 'items': total, 'blankets': quantities['Blankets'], 'badges': badges,
            'requestsHelped': len(requests), 'casesReported': reported,
            'donationsByCategory': [{'category': category, 'quantity': quantity}
                                    for category, quantity in sorted(quantities.items()) if quantity > 0],
            'name': profile['name'], 'lastDelivery': max((row['createdAt'] for row in deliveries), default=None),
            'certificateAvailable': total > 0}
