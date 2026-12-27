"""Read public regional AWS offers; extract verified option presence and cloudfront geography pricing."""
import json, hashlib, argparse
from pathlib import Path
from decimal import Decimal
import ijson

REGIONS = ['us-east-1','ap-southeast-1']


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def options(path, region, service, field, predicate):
    values = set()
    with path.open('rb') as f:
        for _, product in ijson.kvitems(f,'products'):
            a = product['attributes']
            if a.get('regionCode') == region and predicate(a,product) and a.get(field):
                values.add(a[field])
    if not values:
        raise ValueError(f'No options {region}/{service}')
    return dict(region=region, resourceType='AWS::EC2::Instance' if service=='AmazonEC2' else 'AWS::RDS::DBInstance',
                field='InstanceType' if service=='AmazonEC2' else 'DBInstanceClass', values=sorted(values),
                source=f'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/{service}/current/{region}/index.json',
                sourceSha256=sha(path))


def cloudfront(path):
    data=json.loads(path.read_text())
    rows=[]
    suffixes={'DataTransfer-Out-Bytes':'cloudfront.viewer-data-out','Requests-Tier1':'cloudfront.http-requests',
              'Requests-Tier2-HTTPS':'cloudfront.https-requests'}
    digest=sha(path)
    for sku,prod in data['products'].items():
        a=prod['attributes']
        usage=a.get('usagetype','')
        prefix,sep,suffix=usage.partition('-')
        if not sep or suffix not in suffixes: continue
        geo=a.get('fromLocation') if suffix=='DataTransfer-Out-Bytes' else a.get('location')
        if not geo or geo == 'Any' or (suffix=='DataTransfer-Out-Bytes' and (a.get('transferType')!='CloudFront Outbound' or a.get('toLocation')!='External')): continue
        terms=data['terms'].get('OnDemand',{}).get(sku,{})
        if len(terms)!=1: raise ValueError(f'Unexpected terms {sku}')
        term=next(iter(terms.values()))
        dimensions=[{k:d[k] for k in ('rateCode','beginRange','endRange','unit','pricePerUnit')} for d in term['priceDimensions'].values()]
        dimensions.sort(key=lambda d:Decimal(d['beginRange']))
        rows.append(dict(region='global', geography=geo,serviceCode='AmazonCloudFront',meter=suffixes[suffix],
                         sku=sku,productFamily=prod['productFamily'],attributes=a,offerVersion=data['version'],
                         publicationDate=data['publicationDate'],effectiveDate=term['effectiveDate'],offerTermCode=term['offerTermCode'],
                         dimensions=dimensions,source='https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudFront/current/index.json',sourceSha256=digest))
    return rows


def extract(directory):
    opts=[]
    for region in REGIONS:
        opts.append(options(directory/f'{region}-AmazonEC2.json',region,'AmazonEC2','instanceType',
                            lambda a,p:p.get('productFamily')=='Compute Instance' and all(a.get(k)==v for k,v in dict(
                                operatingSystem='Linux',tenancy='Shared',preInstalledSw='NA',capacitystatus='Used',marketoption='OnDemand',operation='RunInstances').items())))
        opts.append(options(directory/f'{region}-AmazonRDS.json',region,'AmazonRDS','instanceType',
                            lambda a,p:p.get('productFamily')=='Database Instance' and a.get('databaseEngine')=='PostgreSQL'))
    return dict(options=opts,cloudfront=cloudfront(directory/'AmazonCloudFront.json'))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('directory',type=Path)
    parser.add_argument('output',type=Path)
    args=parser.parse_args()
    args.output.write_text(json.dumps(extract(args.directory),indent=2)+'\n')
