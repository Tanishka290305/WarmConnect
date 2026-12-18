from datetime import datetime, timezone

from .domain import Problem, public, record, text


def list_conversations(service):
    return [{'id': row['id'], 'requestId': row['requestId'], 'location': row['location'],
             'title': row['item']['name'], 'updatedAt': row.get('messageAt'),
             'lastMessage': row.get('lastMessage'), 'unread': unread(service, row['id'], row.get('messageAt'), row['lastMessageMine'])}
            for row in service.allocations({}) if row['status'] != 'cancelled' or row.get('messageAt')]


def unread(service, identifier, updated, own_message):
    subject = service.user_id()
    if not updated or own_message:
        return False
    receipt = service.store.get(f'receipt#{identifier}:{subject}')
    return not receipt or receipt['readAt'] < updated


def thread(service, identifier):
    allocation = service.get_allocation(identifier)
    rows = sorted((row for row in service.store.list('message') if row['allocationId'] == identifier),
                  key=lambda row: row['createdAt'])
    subject = service.user_id()
    return {'id': identifier, 'requestId': allocation['requestId'], 'title': allocation['item']['name'],
            'canSend': allocation['status'] != 'cancelled',
            'messages': [{**public(row, 'sender'), 'mine': row['sender'] == subject} for row in rows[-100:]]}


def send(service, identifier, data, token):
    subject = service.user_id()
    content = text(data, 'text', 1000)

    def prepare():
        allocation = service.require('allocation', identifier)
        permissions = service.get_allocation(identifier)
        if permissions['status'] == 'cancelled' or allocation['status'] == 'cancelled':
            raise Problem(409, 'This contribution conversation is closed.')
        row = record('message', allocationId=identifier, sender=subject, text=content)
        updated = {**allocation, 'messageAt': row['createdAt'], 'lastMessage': content, 'lastSender': subject}
        return [(row, None), (updated, allocation)], {'id': row['id']}

    return service.mutate('send-message:' + identifier, token, data, prepare)


def mark_read(service, identifier, data, token):
    subject = service.user_id()
    service.get_allocation(identifier)
    receipt_id = f'{identifier}:{subject}'

    def prepare():
        old = service.store.get('receipt#' + receipt_id)
        row = record('receipt', id=receipt_id, readAt=datetime.now(timezone.utc).isoformat())
        return [(row, old)], {'id': identifier}

    return service.mutate('read-messages:' + identifier, token, data, prepare)
