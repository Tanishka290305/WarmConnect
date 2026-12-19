from datetime import datetime, timezone

from .domain import Problem, public, record, text


OFFER_PREFIX = 'offer-'


def can_chat_about_offer(offer, subject, organisation):
    assigned = offer.get('organisationId')
    return bool(assigned and (offer['donorId'] == subject or assigned == organisation))


def offer_conversation(service, identifier):
    subject = service.user_id()
    offer = service.require('offer', identifier[len(OFFER_PREFIX):])
    if not can_chat_about_offer(offer, subject, service.organisation_for_user()):
        raise Problem(404, 'Conversation was not found.')
    return offer


def person_name(service, identifier, fallback):
    profile = service.store.get('profile#' + identifier) or {}
    return (profile.get('name') or '').strip() or fallback


def organisation_name(service, identifier):
    organisation = service.store.get('organisation#' + identifier) or {}
    return (organisation.get('name') or '').strip() or 'Organisation'


def offer_details(service, offer):
    donor = offer['donorId']
    donor_name = person_name(service, donor, 'Donor')
    group_name = organisation_name(service, offer['organisationId'])
    title = group_name if donor == service.user_id() else donor_name
    return {'offerId': offer['id'], 'title': title, 'topic': 'Donation: ' + offer['name']}, {donor: donor_name}, group_name


def allocation_details(service, allocation):
    target = service.require('allocation', allocation['id'])
    request = service.require('request', target['requestId'])
    coordinating = target.get('organisationId')
    if not coordinating and target.get('offerId'):
        coordinating = service.require('offer', target['offerId']).get('organisationId')
    coordinating = coordinating or request.get('organisationId')
    people = {target['donorId']: person_name(service, target['donorId'], 'Donor'),
              request['reporterId']: person_name(service, request['reporterId'], 'Requester')}
    group_name = organisation_name(service, coordinating) if coordinating else None
    names = [name for identifier, name in people.items() if identifier != service.user_id()]
    if group_name and coordinating != service.organisation_for_user():
        names.append(group_name)
    title = ' · '.join(names) or group_name or 'Contribution conversation'
    return {'requestId': allocation['requestId'], 'title': title, 'topic': 'Contribution: ' + allocation['item']['name']}, people, group_name


def list_conversations(service):
    subject = service.user_id()
    organisation = service.organisation_for_user()
    rows = []
    for row in service.allocations({}):
        if row['status'] == 'cancelled' and not row.get('messageAt'):
            continue
        details, _, _ = allocation_details(service, row)
        rows.append({'id': row['id'], **details, 'location': row['location'], 'updatedAt': row.get('messageAt'),
                     'lastMessage': row.get('lastMessage'), 'unread': unread(service, row['id'], row.get('messageAt'), row['lastMessageMine'])})
    for offer in service.store.list('offer'):
        if not can_chat_about_offer(offer, subject, organisation):
            continue
        identifier = OFFER_PREFIX + offer['id']
        details, _, _ = offer_details(service, offer)
        rows.append({'id': identifier, **details,
                     'updatedAt': offer.get('messageAt'), 'lastMessage': offer.get('lastMessage'),
                     'unread': unread(service, identifier, offer.get('messageAt'), offer.get('lastSender') == subject)})
    return sorted(rows, key=lambda row: row.get('updatedAt') or '', reverse=True)[:150]


def unread(service, identifier, updated, own_message):
    subject = service.user_id()
    if not updated or own_message:
        return False
    receipt = service.store.get(f'receipt#{identifier}:{subject}')
    return not receipt or receipt['readAt'] < updated


def thread(service, identifier):
    if identifier.startswith(OFFER_PREFIX):
        offer = offer_conversation(service, identifier)
        field, reference = 'offerId', offer['id']
        details, people, group_name = offer_details(service, offer)
        can_send = True
    else:
        allocation = service.get_allocation(identifier)
        field, reference = 'allocationId', identifier
        details, people, group_name = allocation_details(service, allocation)
        can_send = allocation['status'] != 'cancelled'
    rows = sorted((row for row in service.store.list('message') if row.get(field) == reference),
                  key=lambda row: row['createdAt'])
    subject = service.user_id()
    messages = []
    for row in rows[-100:]:
        sender = row['sender']
        if sender not in people:
            people[sender] = person_name(service, sender, group_name or 'Participant')
        messages.append({**public(row, 'sender'), 'mine': sender == subject, 'senderName': people[sender]})
    return {'id': identifier, **details, 'canSend': can_send, 'messages': messages}


def send(service, identifier, data, token):
    subject = service.user_id()
    content = text(data, 'text', 1000)
    if identifier.startswith(OFFER_PREFIX):
        offer_conversation(service, identifier)
    else:
        service.get_allocation(identifier)

    def prepare():
        if identifier.startswith(OFFER_PREFIX):
            target = offer_conversation(service, identifier)
            field, reference = 'offerId', target['id']
        else:
            target = service.require('allocation', identifier)
            permissions = service.get_allocation(identifier)
            if permissions['status'] == 'cancelled' or target['status'] == 'cancelled':
                raise Problem(409, 'This contribution conversation is closed.')
            field, reference = 'allocationId', identifier
        row = record('message', **{field: reference}, sender=subject, text=content)
        updated = {**target, 'messageAt': row['createdAt'], 'lastMessage': content, 'lastSender': subject}
        return [(row, None), (updated, target)], {'id': row['id']}

    return service.mutate('send-message:' + identifier, token, data, prepare)


def mark_read(service, identifier, data, token):
    subject = service.user_id()
    if identifier.startswith(OFFER_PREFIX):
        offer_conversation(service, identifier)
    else:
        service.get_allocation(identifier)
    receipt_id = f'{identifier}:{subject}'

    def prepare():
        old = service.store.get('receipt#' + receipt_id)
        row = record('receipt', id=receipt_id, readAt=datetime.now(timezone.utc).isoformat())
        return [(row, old)], {'id': identifier}

    return service.mutate('read-messages:' + identifier, token, data, prepare)
