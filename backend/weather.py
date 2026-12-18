import json
import os
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .domain import record
from .storage import WriteConflict


UTC = timezone.utc
INDIA = timezone(timedelta(hours=5, minutes=30))
API = 'https://api.open-meteo.com/v1/forecast'


def area_key(location):
    return f'{float(location["latitude"]):.2f},{float(location["longitude"]):.2f}'


def fetch_forecast(location):
    latitude, longitude = area_key(location).split(',')
    query = {'latitude': latitude, 'longitude': longitude, 'timezone': 'UTC', 'forecast_days': 3,
             'current': 'temperature_2m,wind_speed_10m,rain', 'hourly': 'temperature_2m'}
    request = Request(f'{API}?{urlencode(query)}', headers={'Accept': 'application/json', 'User-Agent': 'WarmConnect'})
    with urlopen(request, timeout=4) as result:
        return json.loads(result.read(65536), parse_float=Decimal)


def forecast_view(payload, now):
    def value(raw):
        if isinstance(raw, (int, Decimal)) and not isinstance(raw, bool):
            return raw
        raise ValueError('Invalid forecast reading')

    conditions, hourly = payload['current'], payload['hourly']
    hours = sorted((datetime.fromisoformat(instant).replace(tzinfo=UTC), value(temperature))
                   for instant, temperature in zip(hourly['time'], hourly['temperature_2m']) if temperature is not None)
    now_local = now.astimezone(INDIA)
    tonight = now_local.replace(hour=18, minute=0, second=0, microsecond=0)
    if now_local.hour < 8:
        tonight -= timedelta(days=1)
    overnight = [temperature for instant, temperature in hours if tonight <= instant < tonight + timedelta(hours=14)]
    horizon = [(instant, temperature) for instant, temperature in hours if now <= instant <= now + timedelta(hours=24)]
    if not overnight or not horizon:
        raise ValueError('Forecast is missing the relevant time range')
    return {'temperature': value(conditions['temperature_2m']), 'forecastMinimum': min(overnight),
            'windSpeed': value(conditions['wind_speed_10m']), 'rainfall': value(conditions['rain']),
            'hourly': [{'time': instant.isoformat(), 'temperature': temperature} for instant, temperature in horizon],
            'cachedAt': now.isoformat()}


class Weather:
    def __init__(self, database):
        self.database = database
        self.cache = {}
        self.enabled = os.environ.get('WARMCONNECT_WEATHER_ENABLED') == '1'

    def read(self, location, fetch=False):
        key = area_key(location)
        if key in self.cache and not fetch:
            return self.cache[key]
        old = self.database.get('weather#' + key)
        now = datetime.now(UTC)
        if fetch and self.enabled and (not old or datetime.fromisoformat(old['retryAfter']) <= now):
            old = self.refresh(location, key, old, now)
        if old and old.get('forecast'):
            result = old['forecast']
            age = now - datetime.fromisoformat(result['cachedAt'])
            weather = {**result, 'stale': age > timedelta(hours=1)} if age <= timedelta(hours=6) else None
        else:
            weather = None
        self.cache[key] = weather
        return weather

    def refresh(self, location, key, old, now):
        try:
            forecast = forecast_view(fetch_forecast(location), now)
            retry = now + timedelta(hours=1)
        except (URLError, TimeoutError, ValueError, KeyError, TypeError):
            forecast = old.get('forecast') if old else None
            retry = now + timedelta(minutes=5)
        row = record('weather', id=key, forecast=forecast, retryAfter=retry.isoformat())
        try:
            self.database.write([(row, old)])
        except WriteConflict:
            return self.database.get(row['key']) or old
        return row


def exposure(request, weather):
    if not weather:
        return 0.0
    cold = max(0, min(1, (15 - float(weather['forecastMinimum'])) / 15))
    wind = max(0, min(1, float(weather['windSpeed']) / 35))
    rain = max(0, min(1, float(weather['rainfall']) / 6))
    shelter = request.get('shelter', '').casefold()
    outdoors = any(word in shelter for word in ('outdoor', 'outside', 'unsheltered', 'exposed', 'no shelter'))
    return min(1, .75 * cold + .15 * wind + .1 * rain + (.15 if outdoors else 0))


def priority(request, weather):
    if request['urgent']:
        return 'urgent'
    deadline = request.get('requiredBy')
    soon = bool(deadline and datetime.fromisoformat(deadline) <= datetime.now(UTC) + timedelta(hours=12))
    return 'high' if soon or exposure(request, weather) >= .5 else 'normal'
