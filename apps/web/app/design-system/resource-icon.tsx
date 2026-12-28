'use client';

import { useTheme } from './theme';
import manifest from '../../public/aws-icons/manifest.json';

type Asset = keyof typeof manifest.assets;
const resources: Record<string, Asset> = {
  'AWS::EC2::VPC': 'vpc-boundary',
  'AWS::EC2::InternetGateway': 'internet-gateway',
  'AWS::EC2::NatGateway': 'nat-gateway',
  'AWS::EC2::Instance': 'ec2-instance',
  'AWS::EC2::Volume': 'ebs-volume',
  'AWS::ElasticLoadBalancingV2::LoadBalancer': 'alb',
  'AWS::S3::Bucket': 's3-bucket',
  'AWS::CloudFront::Distribution': 'cloudfront-distribution',
  'AWS::ApiGatewayV2::Api': 'api-endpoint',
  'AWS::Lambda::Function': 'lambda-function',
  'AWS::RDS::DBInstance': 'rds',
  'AWS::DynamoDB::Table': 'dynamodb-table',
  'AWS::SQS::Queue': 'sqs-queue',
  'AWS::SNS::Topic': 'sns-topic',
};
function NetworkBoundaryIcon({ kind }: { kind: 'subnet' | 'availability-zone' }) {
  return <svg data-network-symbol={kind} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" focusable="false">
    {kind === 'availability-zone' ? <>
      <rect x="2.5" y="2.5" width="19" height="19" rx="3" strokeDasharray="2 2.5" />
      <path d="M6.5 16v-5h4v5m3 0V8h4v8M5 16h14" />
    </> : <>
      <rect x="2.5" y="4" width="19" height="16" rx="3" />
      <path d="M3 9h18m-9 0v10.5" />
      <path d="M7 14.5h1m8 0h1" />
    </>}
  </svg>;
}

export function resourceIconPath(resourceType: string | undefined, subnetType: unknown, theme: string, familyId?: string) {
  const isSubnet = resourceType === 'AWS::EC2::Subnet';
  const asset = isSubnet && (subnetType === 'public' || subnetType === 'private') ? 'subnet-' + subnetType as Asset
    : resourceType === 'AWS::EC2::SecurityGroup' ? ('general-shield-' + theme) as Asset
    : resourceType ? (Object.hasOwn(resources, resourceType) ? resources[resourceType] : undefined)
    : familyId && Object.hasOwn(manifest.assets, familyId) ? familyId as Asset : undefined;
  return asset ? '/aws-icons/' + manifest.assets[asset].file : undefined;
}

export function ResourceIcon({ resourceType, familyId, fallback = 'EXT', subnetType }: {
  resourceType?: string; familyId?: string; fallback?: string; subnetType?: unknown;
}) {
  const { theme } = useTheme();
  const asset = resourceIconPath(resourceType,subnetType,theme,familyId);
  const boundary = !asset && (resourceType === 'AWS::EC2::Subnet' ? 'subnet' : resourceType === 'logical:az' ? 'availability-zone' : undefined);
  return <span className="ap-resource-icon" data-rendering={asset || boundary ? 'graphic' : 'text'} aria-hidden="true">
    {asset ? <img src={asset} alt="" width={28} height={28} draggable={false} />
      : boundary ? <NetworkBoundaryIcon kind={boundary} /> : fallback}
  </span>;
}
