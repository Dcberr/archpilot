'use client';

import { useEffect, useRef } from 'react';
import { Button, StatusBadge } from '../design-system/components';
import type { Graph, Issue, ServiceCatalog } from './types';
import { describeIssue } from './validation';

export function ValidationPanel({ graph, catalog, issues, blocked, updating, onLocate }: {
  graph: Graph; catalog: ServiceCatalog; issues: Issue[]; blocked: boolean; updating: boolean;
  onLocate: (id: string, field?: string) => void;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (blocked && details.current) details.current.open = true; }, [blocked]);
  const errors = issues.filter(issue => issue.severity === 'error');
  const warnings = issues.filter(issue => issue.severity !== 'error');
  const ordered = [...errors, ...warnings];
  return <details id="studio-validation" ref={details} className="studio-validation">
    <summary><span className="studio-section-title">Kiểm tra kiến trúc</span></summary>
    <div className="studio-section-content">
      <div className="studio-validation-counts">
        {errors.length > 0 && <StatusBadge tone="danger">{errors.length} lỗi cần sửa</StatusBadge>}
        {warnings.length > 0 && <StatusBadge tone="warning">{warnings.length} cảnh báo</StatusBadge>}
      </div>
      {updating && <p className="studio-subtitle">Đang sửa bản nháp. Hiển thị kết quả kiểm tra gần nhất.</p>}
      {ordered.length === 0 && <p className="studio-subtitle">{blocked
        ? 'Bản nháp cần được kiểm tra lại trước khi lưu.'
        : 'Chưa phát hiện vấn đề trong lần kiểm tra gần nhất.'}</p>}
      <ul className="studio-issues">{ordered.map((issue, index) => {
        const item = describeIssue(issue, graph, catalog);
        const isError = issue.severity === 'error';
        return <li key={issue.code + ':' + issue.path + ':' + index} className="studio-issue" data-severity={isError ? 'error' : 'warning'}>
          <article aria-label={item.target + ' · ' + item.title}>
            <div className="studio-issue-heading">
              <h4>{item.target}</h4>
              <StatusBadge tone={isError ? 'danger' : 'warning'}>{isError ? 'Lỗi' : 'Cảnh báo'}</StatusBadge>
            </div>
            <p className="studio-issue-title">{item.title}</p>
            {item.field && <p className="studio-subtitle">{item.field}</p>}
            <p>{item.correction}</p>
            {item.id && <Button type="button" variant="ghost" onClick={() => onLocate(item.id!, item.configKey)}>
              {item.configKey ? 'Mở cài đặt liên quan' : 'Xem trên canvas'}
            </Button>}
            <details className="studio-issue-technical">
              <summary>Chi tiết kỹ thuật</summary>
              <dl>
                <dt>Mã lỗi</dt><dd><code>{issue.code}</code></dd>
                <dt>Vị trí trong JSON</dt><dd><code>{issue.path || '/'}</code></dd>
                {issue.message && <><dt>Thông báo gốc</dt><dd>{issue.message}</dd></>}
              </dl>
            </details>
          </article>
        </li>;
      })}</ul>
    </div>
  </details>;
}
