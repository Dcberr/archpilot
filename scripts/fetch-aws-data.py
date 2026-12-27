"""Explicit public AWS refresh: downloads to caller-selected cache, never uses cloud credentials."""
import argparse
from pathlib import Path
from urllib.request import urlopen
import shutil

REGIONS = ('us-east-1', 'ap-southeast-1')
SERVICES = ('AmazonEC2', 'AWSLambda', 'AmazonS3', 'AmazonRDS', 'AmazonVPC', 'AWSELB', 'AmazonApiGateway', 'AmazonDynamoDB', 'AWSQueueService', 'AmazonSNS', 'AWSDataTransfer')


def download(url, destination):
    temporary = destination.with_suffix(destination.suffix + '.part')
    with urlopen(url, timeout=120) as response, temporary.open('wb') as stream:
        if not response.geturl().startswith(('https://pricing.us-east-1.amazonaws.com/', 'https://schema.cloudformation.')):
            raise ValueError('Unexpected source redirect')
        shutil.copyfileobj(response, stream)
    temporary.replace(destination)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    args.directory.mkdir(parents=True, exist_ok=True)
    download("https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudFront/current/index.json",
             args.directory / "AmazonCloudFront.json")
    for region in REGIONS:
        download(f'https://schema.cloudformation.{region}.amazonaws.com/CloudformationSchema.zip',
                 args.directory / f'{region}-schema.zip')
        for service in SERVICES:
            download(f'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/{service}/current/{region}/index.json',
                     args.directory / f'{region}-{service}.json')
