'use client';

import { useState } from 'react';
import { Button, StatusBadge } from '../design-system/components';
import { studioApi } from './api';

type CostResult = {
  revision: number; pricingSnapshotId: string; pricingPublicationOldest: string;
  knownMonthlySubtotal: string; annualProjection: string; status: CostStatus;
  coverage: { priced: number; missing: number };
  byResource: Record<string, string>; byService: Record<string, string>;
  items: { id: string; resourceId: string; meter: string; subtotal: string; sku: string; quantity: string; unit: string;
    source: string; effectiveDate: string; tiers: { rateCode: string; quantity: string; rate: string; subtotal: string }[] }[];
  missing: { id: string; resourceId: string; meter: string; reason: string }[];
};
type ScenarioResult = {
  revision: number;
  scenarios: { status: CostStatus; knownMonthlySubtotal: string; trafficMultiplier: string; knownMonthlyDelta: string | null;
    changes: { id: string; meter: string; baselineQuantity: string | null; scenarioQuantity: string | null }[] }[];
};
type CostStatus = 'complete' | 'partial' | 'unavailable';

const statusLabels = {
  complete: { label: 'Đủ dữ liệu', tone: 'success' },
  partial: { label: 'Ước tính một phần', tone: 'warning' },
  unavailable: { label: 'Chưa đủ dữ liệu', tone: 'unknown' },
} as const;

const services = new Map([
  ['ec2', 'Amazon EC2'], ['ebs', 'Amazon EBS'], ['vpc', 'Amazon VPC'], ['alb', 'Application Load Balancer'],
  ['s3', 'Amazon S3'], ['cloudfront', 'Amazon CloudFront'], ['apigw', 'Amazon API Gateway'], ['lambda', 'AWS Lambda'],
  ['rds', 'Amazon RDS'], ['dynamodb', 'Amazon DynamoDB'], ['sqs', 'Amazon SQS'], ['sns', 'Amazon SNS'],
  ['network', 'Truyền dữ liệu'],
]);
const meterNames = new Map([
  ['alb.hours','Giờ chạy ALB'], ['alb.lcu','Mức sử dụng LCU'], ['ec2.compute-hours','Giờ chạy EC2'],
  ['s3.standard-storage','Dung lượng S3 Standard'], ['s3.get','Yêu cầu GET'], ['s3.put','Yêu cầu PUT'],
  ['cloudfront.viewer-data-out','Dữ liệu CloudFront gửi đến người xem'],
  ['cloudfront.http-requests','Yêu cầu HTTP'], ['cloudfront.https-requests','Yêu cầu HTTPS'],
]);
const reasons = new Map([
  ['MISSING_INPUT','Thiếu dữ liệu sử dụng'], ['PRICE_UNAVAILABLE','Chưa có đơn giá phù hợp'],
  ['UNVERIFIED_SELECTOR','Cấu hình chưa có giá được xác minh'], ['MISSING_GEOGRAPHY','Chưa chọn khu vực người xem'],
  ['AMBIGUOUS_PRICE','Có nhiều đơn giá khớp'], ['BILLING_METER_AMBIGUOUS','Chưa xác định được tài nguyên chịu phí'],
  ['UNSUPPORTED_PRICE_CONTEXT','Ngữ cảnh tính giá chưa được hỗ trợ'],
]);
const usd = new Intl.NumberFormat('vi-VN', {
  style: 'currency', currency: 'USD', currencyDisplay: 'code', maximumFractionDigits: 3,
});
const date = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeZone: 'UTC' });

function Amount({ value }: { value: string }) {
  const number = Number(value);
  const display = number !== 0 && Math.abs(number) < 0.001
    ? (number < 0 ? '−' : '') + '< ' + usd.format(0.001)
    : usd.format(number);
  return <span className="cost-amount" title={value + ' USD'}>{display}</span>;
}

function CostStatusBadge({ status }: { status: CostStatus }) {
  const { tone, label } = statusLabels[status];
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

export function CostPanel({ projectId, token, revision, dirty, locked, resourceName, onSelect, onError, onPricing }: {
  projectId: string; token: string; revision: number; dirty: boolean; locked: boolean;
  resourceName: (id: string) => string; onSelect: (id: string, focus?: boolean) => void; onError: (message: string) => void; onPricing?: (id:string) => void;
}) {
  const [estimate, setEstimate] = useState<CostResult>();
  const [scenarios, setScenarios] = useState<ScenarioResult>();
  const [pending, setPending] = useState<'estimate' | 'scenarios'>();
  const endpoint = '/projects/' + projectId + '/cost-estimates';
  const stale = Boolean(estimate && (dirty || revision !== estimate.revision));

  async function calculate() {
    setPending('estimate');
    onError('');
    try {
      const result=await studioApi<CostResult>(endpoint, token, 'POST', {expectedRevision:revision});
      setEstimate(result); onPricing?.(result.pricingSnapshotId);
      setScenarios(undefined);
    } catch (error) { onError(String(error)); }
    finally { setPending(undefined); }
  }

  async function compare(pricingSnapshotId: string) {
    setPending('scenarios');
    onError('');
    try {
      setScenarios(await studioApi<ScenarioResult>(endpoint + '/scenarios', token, 'POST', { pricingSnapshotId }));
    } catch (error) { onError(String(error)); }
    finally { setPending(undefined); }
  }

  return <details className="cost-panel"><summary><span className="studio-section-title">Ước tính chi phí</span></summary>
    <div className="cost-content">
      {estimate && <div className="cost-overview" aria-label="Tổng quan chi phí">
        <div className="cost-badges">
          <CostStatusBadge status={estimate.status} />
          {stale && <StatusBadge tone="warning">Bản nháp đã thay đổi</StatusBadge>}
        </div>
        {estimate.status !== 'unavailable' && <dl className="cost-rows">
          <div className="cost-month"><dt>Chi phí đã tính mỗi tháng</dt><dd><Amount value={estimate.knownMonthlySubtotal} /></dd></div>
          <div><dt>Dự phóng 12 tháng</dt><dd><Amount value={estimate.annualProjection} /></dd></div>
        </dl>}
        <p className="cost-coverage">{estimate.coverage.priced} hạng mục đã tính · {estimate.coverage.missing} chưa tính</p>
      </div>}
      <Button type="button" variant={estimate ? 'secondary' : 'primary'} disabled={dirty || locked || Boolean(pending)}
        onClick={() => void calculate()}>{estimate ? 'Tính lại chi phí' : 'Tính chi phí'}</Button>
      {pending && <small role="status">{pending === 'estimate' ? 'Đang tính chi phí…' : 'Đang so sánh kịch bản…'}</small>}
      {estimate && <>
        {Object.keys(estimate.byService).length > 0 && <div>
          <h4>Theo dịch vụ</h4>
          <dl className="cost-rows">{Object.entries(estimate.byService).sort((a, b) => Number(b[1]) - Number(a[1]))
            .map(([service, total]) => <div key={service}><dt>{services.get(service) ?? service}</dt><dd><Amount value={total} /></dd></div>)}</dl>
        </div>}
        {estimate.missing.length > 0 && <details>
          <summary>Hạng mục chưa tính ({estimate.missing.length})</summary>
          <ul>{estimate.missing.map(item => <li key={item.id}>
            <Button type="button" variant="ghost" className="cost-resource" onClick={() => onSelect(item.resourceId, true)}>
              <span>{resourceName(item.resourceId)}<small>{meterNames.get(item.meter) ?? item.meter}</small>
                <small>{reasons.get(item.reason) ?? item.reason}</small></span>
            </Button>
          </li>)}</ul>
        </details>}
        {Object.keys(estimate.byResource).length > 0 && <details>
          <summary>Theo tài nguyên</summary>
          <ul>{Object.entries(estimate.byResource).map(([resource, total]) => <li key={resource}>
            <Button type="button" variant="ghost" className="cost-resource" onClick={() => onSelect(resource)}>
              <span>{resourceName(resource)}</span><Amount value={total} />
            </Button>
          </li>)}</ul>
        </details>}
        {estimate.items.length > 0 && <details>
          <summary>Chi tiết đơn giá</summary>
          {estimate.items.map(item => <details key={item.id}>
            <summary><span className="cost-rate-title">{meterNames.get(item.meter) ?? item.meter}<Amount value={item.subtotal} /></span></summary>
            <dl className="cost-rows">
              <div><dt>Tài nguyên</dt><dd>{resourceName(item.resourceId)}</dd></div>
              <div><dt>Mã hạng mục</dt><dd><code>{item.meter}</code></dd></div>
              <div><dt>Mức sử dụng</dt><dd>{item.quantity} {item.unit}</dd></div>
              <div><dt>SKU</dt><dd><code>{item.sku}</code></dd></div>
              <div><dt>Hiệu lực từ</dt><dd>{date.format(new Date(item.effectiveDate))}</dd></div>
            </dl>
            <ul>{item.tiers.map(tier => <li key={tier.rateCode}>{tier.quantity} × {tier.rate} USD = {tier.subtotal} USD</li>)}</ul>
            <a href={item.source} target="_blank" rel="noreferrer">Bảng giá AWS</a>
          </details>)}
        </details>}
        <details>
          <summary>Nguồn giá và giả định</summary>
          <dl className="cost-rows">
            <div><dt>Bản giá</dt><dd><code title={estimate.pricingSnapshotId}>{estimate.pricingSnapshotId.slice(0, 12)}</code></dd></div>
            <div><dt>Công bố sớm nhất</dt><dd>{date.format(new Date(estimate.pricingPublicationOldest))}</dd></div>
          </dl>
          {Date.now() - Date.parse(estimate.pricingPublicationOldest) > 48 * 3600_000 && <StatusBadge tone="warning">Cần kiểm tra độ mới của giá</StatusBadge>}
          <p>Bậc giá chỉ tính theo mức sử dụng của kiến trúc này, dựa trên giá theo nhu cầu (On-Demand). Chưa gồm thuế, Free Tier, chiết khấu cấp tài khoản và các tính năng ngoài mô hình.</p>
        </details>
        <details>
          <summary>So sánh kịch bản</summary>
          <p>Kịch bản tăng số yêu cầu ứng dụng và tính lại các chỉ số dẫn xuất. Mức sử dụng nhập tay và dung lượng giữ nguyên. LCU thiếu công thức vẫn chưa xác định.</p>
          <Button type="button" disabled={Boolean(pending) || stale || locked}
            onClick={() => void compare(estimate.pricingSnapshotId)}>So sánh 1× / 2× / 5×</Button>
          {scenarios && <>
            {(dirty || revision !== scenarios.revision) && <StatusBadge tone="warning">Kịch bản dựa trên bản nháp cũ</StatusBadge>}
            <ul>{scenarios.scenarios.map(item => <li key={item.trafficMultiplier} className="cost-scenario">
              <div className="cost-rate-title"><strong>{item.trafficMultiplier}× lưu lượng</strong>
                {item.status !== 'unavailable' && <Amount value={item.knownMonthlySubtotal} />}</div>
              <CostStatusBadge status={item.status} />
              <small>{item.knownMonthlyDelta === null ? 'Phạm vi tính giá khác kịch bản gốc' : <>Chênh lệch so với gốc · <Amount value={item.knownMonthlyDelta} /></>}</small>
              {item.changes.length > 0 && <details><summary>Thay đổi mức sử dụng</summary>
                <ul>{item.changes.map(change => <li key={change.id}>{meterNames.get(change.meter) ?? change.meter} · {change.baselineQuantity ?? 'Chưa biết'} → {change.scenarioQuantity ?? 'Chưa biết'}</li>)}</ul>
              </details>}
            </li>)}</ul>
          </>}
        </details>
      </>}
    </div>
  </details>;
}
