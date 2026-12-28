'use client';

import { useEffect, useRef, useState } from 'react';
import type { ArchitectureReview, RuleStatus } from '@archpilot/model';
import { Button, StatusBadge } from '../design-system/components';
import { Select } from '../design-system/select';
import { studioApi } from './api';
import { configCopy, configValueLabel } from './field-copy';
import { getEntity } from './graph';
import type { Graph } from './types';

export const reviewStatus = {
  pass: {label:'Đạt điều kiện',tone:'success'}, fail:{label:'Cần khắc phục',tone:'danger'},
  unknown:{label:'Thiếu dữ liệu',tone:'unknown'}, not_applicable:{label:'Không áp dụng',tone:'info'},
} as const;
const unknownGuidance:Record<string,string>={
  'SEC-01':'Khai báo cổng DB, subnet, tuyến tới Internet Gateway và các Security Group gắn với RDS.',
  'SEC-02':'Xác nhận danh sách Security Group đã đầy đủ và khai báo các quy tắc lưu lượng vào.',
  'SEC-03':'Khai báo phạm vi chính sách bucket, bốn cài đặt Block Public Access và yêu cầu truy cập công khai.',
  'SEC-04':'Xác nhận yêu cầu mã hóa của dự án và cài đặt mã hóa dữ liệu RDS.',
  'REL-01':'Chọn yêu cầu tính sẵn sàng của dự án và chế độ Multi-AZ cho RDS.',
  'REL-02':'Khai báo đầy đủ nhóm EC2 đích, số lượng và vùng sẵn sàng của từng nhóm.',
  'REL-03':'Xác nhận yêu cầu phục hồi và số ngày lưu bản sao tự động của RDS.',
  'COST-01':'Khai báo ngân sách và bổ sung các đầu vào còn thiếu để tính chi phí tương thích.',
};
const pillars: Record<string,string> = {security:'Bảo mật',reliability:'Độ tin cậy',cost_optimization:'Tối ưu chi phí',operational_excellence:'Vận hành',performance_efficiency:'Hiệu suất',sustainability:'Tính bền vững'};
export type Review = ArchitectureReview & {id:string;revision:number;pricingSnapshotId:string|null;createdAt:string;stale?:boolean};
function semanticKey(graph: Graph) {
  const { layout: _layout,...rest } = graph;
  const strip = (items: Graph['nodes'] | Graph['edges']) => items.map(({label:_label,...item})=>item).sort((a,b)=>a.id.localeCompare(b.id));
  return JSON.stringify({...rest,nodes:strip(graph.nodes),groups:strip(graph.groups),edges:strip(graph.edges)});
}

export function ReviewPanel({graph,projectId,token,revision,disabled,onLocate,onError,pricingSnapshotId,onPricing}: {
  graph:Graph;projectId:string;token:string;revision:number;disabled:boolean;onLocate:(id:string,field?:string)=>void;onError:(message:string)=>void;pricingSnapshotId?:string;onPricing:(id:string)=>void;
}) {
  const [review,setReview] = useState<Review>();
  const [reviewKey,setReviewKey] = useState('');
  const [pending,setPending] = useState(false);
  const [filter,setFilter] = useState('all');
  const key = semanticKey(graph);
  const initialKey=useRef(key);
  const generation=useRef(0);
  useEffect(()=>{
    const request=++generation.current;
    void studioApi<{review:Review|null}>('/projects/'+projectId+'/reviews',token).then(response=>{
      if(request!==generation.current||!response.review)return;
      setReview(response.review);setReviewKey(response.review.stale?'':initialKey.current);
    }).catch(()=>{ /* A new evaluation remains available if history cannot be loaded. */ });
    return()=>{generation.current++;};
  },[projectId,token]);
  const stale = Boolean(review && reviewKey!==key);
  const stalePrice=Boolean(review?.pricingSnapshotId&&pricingSnapshotId&&review.pricingSnapshotId!==pricingSnapshotId);
  async function run() {
    generation.current++;setPending(true); onError('');
    try {
      const path='/projects/'+projectId;
      const estimate=await studioApi<{id:string}>(path+'/cost-estimates',token,'POST',{expectedRevision:revision});
      const result=await studioApi<Review>(path+'/reviews',token,'POST',{expectedRevision:revision,estimateId:estimate.id});
      setReview(result); setReviewKey(key);if(result.pricingSnapshotId)onPricing(result.pricingSnapshotId);
    } catch (error) {onError(String(error));} finally {setPending(false);}
  }
  const sorted = review?.results.slice().sort((a,b)=>['fail','unknown','pass','not_applicable'].indexOf(a.status)-['fail','unknown','pass','not_applicable'].indexOf(b.status));
  return <details className="review-panel"><summary><span className="studio-section-title">Đánh giá kiến trúc</span></summary>
    <div className="studio-section-content review-content">
      <p className="studio-hint">Kiểm tra thiết kế theo 8 quy tắc về bảo mật, độ tin cậy và chi phí.</p>
      <Button variant="primary" disabled={disabled||pending} onClick={()=>void run()}>{pending?'Đang đánh giá…':'Chạy đánh giá'}</Button>
      {review&&<>
        {stalePrice&&<StatusBadge tone="warning" live>Bảng giá đã thay đổi · cần đánh giá lại</StatusBadge>}
        {stale&&<StatusBadge tone="warning" live>Bản thiết kế đã thay đổi · cần đánh giá lại</StatusBadge>}
        <div className="review-counts">{(Object.keys(reviewStatus) as RuleStatus[]).map(status=><div key={status}><strong>{review.coverage[status]}</strong><StatusBadge tone={reviewStatus[status].tone}>{reviewStatus[status].label}</StatusBadge></div>)}</div>
        <p className="studio-hint">Chưa đánh giá: {review.coverage.unassessedPillars.map(pillar=>pillars[pillar]).join(', ')}.</p>
        <label>Lọc kết quả<Select aria-label="Lọc kết quả đánh giá" value={filter} onValueChange={setFilter}><option value="all">Tất cả</option>{Object.entries(reviewStatus).map(([status,item])=><option key={status} value={status}>{item.label}</option>)}</Select></label>
        {sorted?.filter(result=>filter==='all'||result.status===filter).map(result=>{
          const target=getEntity(graph,result.primaryResourceId);
          const relevant=result.evidence.find(item=>item.entityId===result.primaryResourceId&&item.fieldPath?.startsWith('/config/'));
          return <article className="review-card" key={result.fingerprint}>
            <div className="review-card-heading"><StatusBadge tone={reviewStatus[result.status].tone}>{reviewStatus[result.status].label}</StatusBadge>{result.severity&&<StatusBadge tone={result.severity==='high'?'danger':'warning'}>{result.severity==='high'?'Rủi ro cao':'Rủi ro trung bình'}</StatusBadge>}</div>
            <small>{pillars[result.pillar]} · {target?.label??(result.primaryResourceId?'Tài nguyên đã thay đổi':'Phạm vi dự án')}</small>
            <h3 className="studio-subtitle">{result.title}</h3>
            {result.status==='unknown'&&<p>{result.reasonCode==='PROVISIONAL_ABOVE_BUDGET'?'Chi phí tạm tính vượt ngân sách nhưng bậc giá còn thiếu dữ liệu. ':''}{unknownGuidance[result.ruleId]}</p>}
            {result.status==='fail'&&<p>{result.recommendation}</p>}
            {target&&<Button onClick={()=>onLocate(target.id,relevant?.fieldPath?.split('/').at(-1))}>Định vị tài nguyên</Button>}
            <details><summary>Bằng chứng và chi tiết kỹ thuật</summary>
              {result.evidence.map((item,index)=><div key={index} className="review-evidence"><strong>{getEntity(graph,item.entityId)?.label??'Dự án'} · {configCopy.get(item.factKey)?.label??item.factKey}</strong><span>{item.observedValue==null?'Chưa khai báo':typeof item.observedValue==='object'?<pre className="ap-code">{JSON.stringify(item.observedValue,null,2)}</pre>:configValueLabel(item.observedValue)}</span>{item.fieldPath&&<small className="ap-code">{item.fieldPath}</small>}{item.entityId&&item.entityId!==result.primaryResourceId&&getEntity(graph,item.entityId)&&<Button variant="ghost" onClick={()=>onLocate(item.entityId!,item.fieldPath?.startsWith('/config/')?item.fieldPath.split('/').at(-1):undefined)}>Mở cài đặt liên quan</Button>}</div>)}
              <small className="ap-code">{result.ruleId} · {result.reasonCode}</small>
              <p>{result.limitations.join(' ')}</p>
              {result.sourceRefs.map(source=><a href={source} target="_blank" rel="noreferrer" key={source}>Tài liệu AWS ↗</a>)}
            </details>
          </article>;
        })}
        {!sorted?.some(result=>filter==='all'||result.status===filter)&&<p className="studio-hint">Không có kết quả trong nhóm này.</p>}
        <details><summary>Thông tin lần đánh giá</summary><small className="ap-code">{review.id}</small><p>R{review.revision} · {review.ruleSetVersion} · {new Date(review.createdAt).toLocaleString('vi-VN')}</p>{review.pricingSnapshotId&&<small className="ap-code">Bảng giá {review.pricingSnapshotId}</small>}</details>
      </>}
    </div>
  </details>;
}
