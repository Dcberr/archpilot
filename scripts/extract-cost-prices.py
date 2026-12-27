"""Extract exact Sprint 5 selectors from public AWS regional offer files."""
import argparse
import hashlib
import json
from decimal import Decimal
from pathlib import Path
import ijson

SELECTORS = json.loads((Path(__file__).parent.parent / 'packages/model/data/sprint5-selectors.json').read_text())


def matches(selector, product, region):
    a = product['attributes']
    usage = a.get('usagetype', '').removeprefix('APS1-' if region == 'ap-southeast-1' else 'USE1-')
    regional = a.get('regionCode') == region or (selector['meter'] == 'network.inter-az' and a.get('fromRegionCode') == a.get('toRegionCode') == region) or (selector['meter'] == 'network.internet-egress' and a.get('fromRegionCode') == region)
    return regional and usage == (selector.get('singaporeUsage', selector['usage']) if region == 'ap-southeast-1' else selector['usage']) and (not selector.get('family') or product.get('productFamily') == selector['family']) and all(a.get(k) == v for k, v in selector['attributes'].items())


def extract(directory):
    rows = []
    for region in ('us-east-1', 'ap-southeast-1'):
        for service in sorted({s['service'] for s in SELECTORS}):
            path = directory / f'{region}-{service}.json'
            selectors = [s for s in SELECTORS if s['service'] == service]
            with path.open('rb') as f:
                sha = hashlib.file_digest(f, 'sha256').hexdigest()
            with path.open('rb') as f:
                version = next(ijson.items(f, 'version'))
            with path.open('rb') as f:
                published = next(ijson.items(f, 'publicationDate'))
            selected = {}
            with path.open('rb') as f:
                for sku, product in ijson.kvitems(f, 'products'):
                    for selector in selectors:
                        if matches(selector, product, region):
                            if selector['usage'] in selected:
                                raise ValueError(f'Ambiguous selector {region} {selector}')
                            selected[selector['usage']] = (sku, product, selector)
            if len(selected) != len(selectors):
                raise ValueError(f'Missing {region} {service}: {[s["usage"] for s in selectors if s["usage"] not in selected]}')
            by_sku = {sku: (product, selector) for sku, product, selector in selected.values()}
            with path.open('rb') as f:
                for sku, terms in ijson.kvitems(f, 'terms.OnDemand'):
                    if sku not in by_sku:
                        continue
                    product, selector = by_sku.pop(sku)
                    if len(terms) != 1:
                        raise ValueError(f'Ambiguous term {sku}')
                    term = next(iter(terms.values()))
                    dimensions = sorted(({k: d[k] for k in ('rateCode','beginRange','endRange','unit','pricePerUnit')} for d in term['priceDimensions'].values()), key=lambda d: Decimal(d['beginRange']))
                    rows.append(dict(region=region, serviceCode=service, meter=selector['meter'], sku=sku, productFamily=product.get('productFamily'), attributes=product['attributes'], offerVersion=version, publicationDate=published, effectiveDate=term['effectiveDate'], offerTermCode=term['offerTermCode'], dimensions=dimensions, source=f'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/{service}/current/{region}/index.json', sourceSha256=sha))
            if by_sku:
                raise ValueError(f'Missing terms {list(by_sku)}')
    return rows


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    args.output.write_text(json.dumps(extract(args.input), indent=2) + '\n')
