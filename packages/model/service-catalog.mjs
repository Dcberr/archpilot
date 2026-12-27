import {
  alb, api, cloudFront, definitions, dynamo, ec2, instance, internetGateway, lambda, natGateway,
  queue, rds, relations, s3, securityGroup, topic, volume,
} from './catalog.mjs';

export const catalogVersion = 'example-v1';
export const regions = ['ap-southeast-1', 'us-east-1'];

const families = [
  ['vpc', 'Amazon VPC', 'Networking', 'VPC', 'Cô lập mạng, chia subnet và kiểm soát lưu lượng.', 'https://docs.aws.amazon.com/vpc/'],
  ['ec2', 'Amazon EC2', 'Compute', 'EC2', 'Chạy application tier và máy chủ tùy biến.', 'https://docs.aws.amazon.com/ec2/'],
  ['ebs', 'Amazon EBS', 'Storage', 'EBS', 'Lưu trữ block gp3 cho EC2.', 'https://docs.aws.amazon.com/ebs/'],
  ['elb', 'Elastic Load Balancing', 'Networking', 'ALB', 'Cân bằng HTTP/HTTPS đến các nhóm EC2.', 'https://docs.aws.amazon.com/elasticloadbalancing/'],
  ['s3', 'Amazon S3', 'Storage', 'S3', 'Lưu object và làm origin cho nội dung tĩnh.', 'https://docs.aws.amazon.com/s3/'],
  ['cloudfront', 'Amazon CloudFront', 'Networking', 'CDN', 'Phân phối nội dung tới người xem qua CDN.', 'https://docs.aws.amazon.com/cloudfront/'],
  ['api', 'Amazon API Gateway', 'Integration', 'API', 'Xuất bản HTTP API kết nối Lambda.', 'https://docs.aws.amazon.com/apigateway/'],
  ['lambda', 'AWS Lambda', 'Compute', 'λ', 'Xử lý sự kiện hoặc request theo nhu cầu.', 'https://docs.aws.amazon.com/lambda/'],
  ['rds', 'Amazon RDS', 'Database', 'RDS', 'Chạy PostgreSQL được quản lý.', 'https://docs.aws.amazon.com/rds/'],
  ['dynamodb', 'Amazon DynamoDB', 'Database', 'DDB', 'Lưu trạng thái key-value và document.', 'https://docs.aws.amazon.com/dynamodb/'],
  ['sqs', 'Amazon SQS', 'Integration', 'SQS', 'Đệm message giữa producer và consumer.', 'https://docs.aws.amazon.com/sqs/'],
  ['sns', 'Amazon SNS', 'Integration', 'SNS', 'Fan-out sự kiện tới SQS hoặc Lambda.', 'https://docs.aws.amazon.com/sns/'],
].map(([id, name, category, icon, useCase, docsUrl]) => ({ id, name, category, icon, useCase, docsUrl }));

const resources = [
  [ec2 + 'VPC', 'vpc', 'VPC', 'Boundary', 'vpc', []],
  [ec2 + 'Subnet', 'vpc', 'Subnet', 'Boundary', 'subnet', []],
  ['logical:az', 'vpc', 'Availability Zone', 'Boundary', 'az', []],
  [securityGroup, 'vpc', 'Security Group', 'Network policy', 'resource', []],
  [internetGateway, 'vpc', 'Internet Gateway', 'Gateway', 'resource', []],
  [natGateway, 'vpc', 'NAT Gateway', 'Gateway', 'resource', ['vpc.nat-hours', 'vpc.nat-data']],
  [instance, 'ec2', 'EC2 Instance', 'Application server', 'resource', ['ec2.compute-hours', 'vpc.public-ipv4']],
  [volume, 'ebs', 'EBS Volume', 'Block storage', 'resource', ['ebs.gp3-storage', 'ebs.gp3-iops', 'ebs.gp3-throughput']],
  [alb, 'elb', 'Application Load Balancer', 'Traffic router', 'resource', ['alb.hours', 'alb.lcu']],
  [s3, 's3', 'S3 Bucket', 'Object storage', 'resource', ['s3.standard-storage', 's3.get', 's3.put']],
  [cloudFront, 'cloudfront', 'CloudFront Distribution', 'Content delivery', 'resource', ['cloudfront.viewer-data-out', 'cloudfront.http-requests', 'cloudfront.https-requests']],
  [api, 'api', 'HTTP API', 'API endpoint', 'resource', ['apigw.http-requests']],
  [lambda, 'lambda', 'Lambda Function', 'Event handler', 'resource', ['lambda.requests', 'lambda.compute']],
  [rds, 'rds', 'RDS PostgreSQL', 'Relational database', 'resource', ['rds.postgres-instance', 'rds.storage', 'rds.backup']],
  [dynamo, 'dynamodb', 'DynamoDB Table', 'Key-value storage', 'resource', ['dynamodb.read', 'dynamodb.write', 'dynamodb.storage']],
  [queue, 'sqs', 'SQS Standard Queue', 'Message buffer', 'resource', ['sqs.standard-requests']],
  [topic, 'sns', 'SNS Standard Topic', 'Pub/sub topic', 'resource', ['sns.standard-publish', 'sns.delivery']],
].map(([type, familyId, name, role, kind, pricingDimensions]) => {
  const definition = definitions.get(type);
  const service = families.find(item => item.id === familyId);
  const fields = Object.entries(definition?.config ?? {}).map(([key, validator]) => {
    const metadata = validator.metadata;
    const fixed = metadata.fixed ?? (metadata.options?.length === 1 ? metadata.options[0] : undefined);
    return { key, ...metadata, fixed, requiredForCost: definition.costFields.includes(key) };
  });
  return {
    type, familyId, name, role, kind, scope: type === cloudFront ? 'global' : kind === 'az' ? 'logical' : 'regional',
    placement: definition?.placement ?? 'none', fields, usage: definition?.usage ?? {},
    regions, availability: 'design-supported', pricingDimensions,
    pricingCoverage: pricingDimensions.length ? (['ec2', 's3', 'lambda'].includes(familyId) ? 'verified-sample' : 'mapping-planned') : 'no-direct-meter',
    docsUrl: service.docsUrl, icon: service.icon,
  };
});

export const serviceCatalog = { version: catalogVersion, regions, families, resources, relations };
