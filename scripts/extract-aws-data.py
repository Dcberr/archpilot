"""Extract supported on-demand meters and provider field names from official regional files.
Requires Python ijson. Uses a downloaded input directory, writes a candidate JSON file only.
"""
import argparse
import hashlib
import json
import zipfile
from pathlib import Path
import ijson

REGIONS = ('us-east-1', 'ap-southeast-1')
SERVICES = ('AmazonEC2', 'AWSLambda', 'AmazonS3')
TYPES = ('EC2::VPC', 'EC2::Subnet', 'EC2::SecurityGroup', 'EC2::InternetGateway',
         'EC2::NatGateway', 'EC2::Instance', 'EC2::Volume', 'ElasticLoadBalancingV2::LoadBalancer',
         'S3::Bucket', 'CloudFront::Distribution', 'ApiGatewayV2::Api', 'Lambda::Function',
         'RDS::DBInstance', 'DynamoDB::Table', 'SQS::Queue', 'SNS::Topic')


def checksum(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def select(product, region, service):
    a = product['attributes']
    if a.get('regionCode') != region:
        return None
    usage = a.get('usagetype', '')
    if service == 'AmazonEC2':
        if a.get('volumeApiName') == 'gp3':
            for suffix, meter in [('EBS:VolumeUsage.gp3', 'ebs.gp3-storage'),
                                  ('EBS:VolumeP-IOPS.gp3', 'ebs.gp3-iops'),
                                  ('EBS:VolumeP-Throughput.gp3', 'ebs.gp3-throughput')]:
                if usage.endswith(suffix):
                    return meter
        exact = dict(instanceType='t3.micro', operatingSystem='Linux', tenancy='Shared',
                     preInstalledSw='NA', capacitystatus='Used', marketoption='OnDemand', operation='RunInstances')
        if product.get('productFamily') == 'Compute Instance' and all(a.get(k) == v for k, v in exact.items()) and usage.endswith('BoxUsage:t3.micro'):
            return 'ec2.compute-hours'
    if service == 'AWSLambda':
        if a.get('group') == 'AWS-Lambda-Requests' and usage.endswith('Request'):
            return 'lambda.requests'
        if a.get('group') == 'AWS-Lambda-Duration' and usage.endswith('Lambda-GB-Second'):
            return 'lambda.compute'
    if service == 'AmazonS3':
        if product.get('productFamily') == 'Storage' and a.get('storageClass') == 'General Purpose' and usage in ('TimedStorage-ByteHrs', 'APS1-TimedStorage-ByteHrs'):
            return 's3.standard-storage'
        if a.get('group') == 'S3-API-Tier1' and usage.endswith('Requests-Tier1'):
            return 's3.put'
        if a.get('group') == 'S3-API-Tier2' and usage.endswith('Requests-Tier2'):
            return 's3.get'
    return None


def extract_prices(directory):
    from decimal import Decimal
    rows = []
    for region in REGIONS:
        for service in SERVICES:
            path = directory / f'{region}-{service}.json'
            source = f'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/{service}/current/{region}/index.json'
            sha = checksum(path)
            with path.open('rb') as f:
                version = next(ijson.items(f, 'version'))
            with path.open('rb') as f:
                published = next(ijson.items(f, 'publicationDate'))
            matches = {}
            with path.open('rb') as f:
                for sku, product in ijson.kvitems(f, 'products'):
                    meter = select(product, region, service)
                    if meter:
                        if meter in [item[0] for item in matches.values()]:
                            raise ValueError(f'Ambiguous product: {region} {meter}')
                        matches[sku] = (meter, product)
            if len(matches) != {'AmazonEC2': 4, 'AWSLambda': 2, 'AmazonS3': 3}[service]:
                raise ValueError(f'Incomplete selector coverage: {region} {service}')
            with path.open('rb') as f:
                for sku, terms in ijson.kvitems(f, 'terms.OnDemand'):
                    if sku not in matches:
                        continue
                    meter, product = matches.pop(sku)
                    if len(terms) != 1:
                        raise ValueError(f'Ambiguous term: {sku}')
                    term = next(iter(terms.values()))
                    dimensions = [{key: dim[key] for key in ('rateCode','beginRange','endRange','unit','pricePerUnit')}
                                  for dim in term['priceDimensions'].values()]
                    dimensions.sort(key=lambda dim: Decimal(dim['beginRange']))
                    rows.append(dict(region=region, serviceCode=service, meter=meter, sku=sku,
                                     productFamily=product.get('productFamily'), attributes=product['attributes'],
                                     offerVersion=version, publicationDate=published, effectiveDate=term['effectiveDate'],
                                     offerTermCode=term['offerTermCode'], dimensions=dimensions, source=source, sourceSha256=sha))
            if matches:
                raise ValueError(f'Missing on-demand terms: {list(matches)}')
    return rows


def extract_catalog(directory):
    result = []
    for region in REGIONS:
        path = directory / f'{region}-schema.zip'
        digest = checksum(path)
        with zipfile.ZipFile(path) as archive:
            for resource in TYPES:
                filename = ('AWS::' + resource).replace('::', '-').lower() + '.json'
                raw = archive.read(filename)
                schema = json.loads(raw)
                if schema['typeName'] != 'AWS::' + resource:
                    raise ValueError(filename)
                result.append(dict(region=region, resourceType=schema['typeName'],
                                   fields=sorted(schema.get('properties', {})),
                                   source=f'https://schema.cloudformation.{region}.amazonaws.com/CloudformationSchema.zip',
                                   sourceSha256=digest, providerSchemaSha256=hashlib.sha256(raw).hexdigest()))
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    import runpy
    additional = runpy.run_path(str(Path(__file__).with_name('extract-regional-options.py')))['extract'](args.input)
    extra_prices = runpy.run_path(str(Path(__file__).with_name('extract-cost-prices.py')))['extract'](args.input)
    candidate = dict(prices=extract_prices(args.input) + additional['cloudfront'] + extra_prices,
                     catalog=extract_catalog(args.input), options=additional['options'])
    args.output.write_text(json.dumps(candidate, indent=2) + '\n')
    print(f"Extracted {len(candidate['prices'])} price groups and {len(candidate['catalog'])} regional schemas")
