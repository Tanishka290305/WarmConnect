import os
from decimal import Decimal

import boto3
from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError


class WriteConflict(Exception):
    pass


class Store:
    def __init__(self, client=None, table=None):
        local = os.environ.get('DYNAMODB_ENDPOINT')
        options = ({'endpoint_url': local, 'aws_access_key_id': 'local',
                    'aws_secret_access_key': 'local'} if local else {})
        self.client = client or boto3.client('dynamodb', region_name=os.environ.get('AWS_REGION', 'ap-south-1'), **options)
        self.table = table or os.environ.get('WARMCONNECT_TABLE', 'warmconnect-dev')
        self.encoder = TypeSerializer()
        self.decoder = TypeDeserializer()

    def encode(self, values):
        return {name: self.encoder.serialize(value) for name, value in values.items()}

    def decode(self, values):
        return {name: self.decoder.deserialize(value) for name, value in values.items()}

    def get(self, key):
        result = self.client.get_item(TableName=self.table, Key=self.encode({'key': key}), ConsistentRead=True)
        return self.decode(result['Item']) if 'Item' in result else None

    def list(self, kind):
        options = {'TableName': self.table, 'ConsistentRead': True,
                   'FilterExpression': '#kind = :kind', 'ExpressionAttributeNames': {'#kind': 'kind'},
                   'ExpressionAttributeValues': self.encode({':kind': kind})}
        while True:
            page = self.client.scan(**options)
            yield from (self.decode(item) for item in page['Items'])
            if 'LastEvaluatedKey' not in page:
                return
            options['ExclusiveStartKey'] = page['LastEvaluatedKey']

    def write(self, updates, checks=()):
        operations = []
        for record, previous in updates:
            if previous is None:
                put = {'ConditionExpression': 'attribute_not_exists(#key)',
                       'ExpressionAttributeNames': {'#key': 'key'}}
                revision = 1
            else:
                put = {'ConditionExpression': '#revision = :previous',
                       'ExpressionAttributeNames': {'#revision': 'revision'},
                       'ExpressionAttributeValues': self.encode({':previous': previous['revision']})}
                revision = previous['revision'] + 1
            put.update(TableName=self.table, Item=self.encode({**record, 'revision': revision}))
            operations.append({'Put': put})
        for previous in checks:
            operations.append({'ConditionCheck': {
                'TableName': self.table, 'Key': self.encode({'key': previous['key']}),
                'ConditionExpression': '#revision = :previous',
                'ExpressionAttributeNames': {'#revision': 'revision'},
                'ExpressionAttributeValues': self.encode({':previous': previous['revision']}),
            }})
        try:
            self.client.transact_write_items(TransactItems=operations)
        except ClientError as exc:
            if exc.response['Error']['Code'] in {'TransactionCanceledException', 'TransactionConflictException'}:
                reasons = {reason.get('Code') for reason in exc.response.get('CancellationReasons', [])}
                if not reasons or reasons <= {'None', 'ConditionalCheckFailed', 'TransactionConflict'}:
                    raise WriteConflict() from exc
            raise

    def create_local_table(self):
        try:
            self.client.create_table(TableName=self.table, BillingMode='PAY_PER_REQUEST',
                                     AttributeDefinitions=[{'AttributeName': 'key', 'AttributeType': 'S'}],
                                     KeySchema=[{'AttributeName': 'key', 'KeyType': 'HASH'}])
        except self.client.exceptions.ResourceInUseException:
            pass
        self.client.get_waiter('table_exists').wait(TableName=self.table)


def json_value(value):
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    raise TypeError(f'Cannot encode {type(value).__name__}')
