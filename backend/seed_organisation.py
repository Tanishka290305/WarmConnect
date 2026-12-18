"""Register one authorised Cognito user as a member of an existing or new organisation."""
import argparse
import re
from uuid import UUID

import boto3

from .domain import CATEGORIES, Problem, coordinates, record
from .storage import Store, WriteConflict


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile', required=True)
    parser.add_argument('--region', required=True)
    parser.add_argument('--table', required=True)
    parser.add_argument('--organisation-id', required=True)
    parser.add_argument('--name', required=True)
    parser.add_argument('--city', required=True)
    parser.add_argument('--type', required=True)
    parser.add_argument('--cognito-sub', required=True, type=UUID)
    parser.add_argument('--collection-area')
    parser.add_argument('--latitude')
    parser.add_argument('--longitude')
    parser.add_argument('--collection-hours')
    parser.add_argument('--contact')
    parser.add_argument('--category', action='append', choices=sorted(CATEGORIES))
    parser.add_argument('--apply', action='store_true', help='Write the organisation and membership')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-z][a-z0-9-]{1,39}', args.organisation_id):
        parser.error('Use a lowercase organisation ID with letters, numbers or hyphens.')
    labels = (args.name, args.city, args.type)
    if any(not 1 <= len(label.strip()) <= 150 for label in labels):
        parser.error('Name, city and type must each contain between 1 and 150 characters.')
    if not re.fullmatch(r'warmconnect-[a-z0-9-]{1,60}', args.table):
        parser.error('Specify the WarmConnect stack table name.')
    collection = None
    if args.collection_area or args.latitude or args.longitude:
        if not args.collection_area or not 1 <= len(args.collection_area.strip()) <= 150:
            parser.error('Specify a collection area of up to 150 characters.')
        try:
            collection = {'area': args.collection_area.strip(), 'city': args.city.strip(),
                          **coordinates({'latitude': args.latitude, 'longitude': args.longitude})}
        except Problem as exc:
            parser.error(exc.body['message'])
    if not args.apply:
        print(f'Dry run. Target profile {args.profile}, region {args.region}, table {args.table}.')
        print('Confirm that the Cognito user is authorised by the organisation before applying.')
        return
    session = boto3.Session(profile_name=args.profile, region_name=args.region)
    database = Store(client=session.client('dynamodb'), table=args.table)
    org = record('organisation', id=args.organisation_id, name=args.name.strip(), city=args.city.strip(),
                 type=args.type.strip())
    if collection:
        org['location'] = collection
    optional = {'collectionHours': args.collection_hours, 'contact': args.contact, 'categories': args.category}
    if any(len(value) > 250 for value in optional.values() if isinstance(value, str)):
        parser.error('Contact and collection hours must be at most 250 characters each.')
    org.update({key: value for key, value in optional.items() if value})
    membership = record('membership', id=str(args.cognito_sub), organisationId=org['id'])
    existing_org = database.get(org['key'])
    existing_member = database.get(membership['key'])
    if existing_org and any(existing_org.get(key) != org[key] for key in ('name', 'city', 'type')):
        parser.error('An organisation with this ID already has different details.')
    if existing_member and existing_member['organisationId'] != org['id']:
        parser.error('This Cognito user already belongs to a different organisation.')
    changes = [(new, None) for new, existing in ((org, existing_org), (membership, existing_member)) if not existing]
    if existing_org:
        updates = {key: org[key] for key in ('location', *optional) if key in org and org[key] != existing_org.get(key)}
        if updates:
            changes.append(({**existing_org, **updates}, existing_org))
    if changes:
        try:
            database.write(changes)
        except WriteConflict:
            parser.error('Records changed while registering this account. Review the inputs and retry.')
    print('Organisation membership is registered.')


if __name__ == '__main__':
    main()
