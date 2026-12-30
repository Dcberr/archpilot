'use client';

import { useEffect, useState } from 'react';
import type { ArchitectureComparison, PropertyChange } from '@archpilot/model';
import { Button, StatusBadge } from '../design-system/components';
import { Modal } from '../design-system/modal';
import { Select } from '../design-system/select';
import { useTheme } from '../design-system/theme';
import { studioApi } from './api';
import { downloadBlob, downloadGraph, renderGraph } from './export-graph';
import { configCopy, configValueLabel, unitLabel, usageCopy } from './field-copy';
import { getEntity } from './graph';
import type { Graph, Version } from './types';

type VersionContext = {snapshot:Graph;revision:number;estimate:{status:string;knownMonthlySubtotal:string;coverage:{priced:number;missing:number}}};
export type Comparison = ArchitectureComparison & {baseline:VersionContext;candidate:VersionContext;pricingSnapshotId:string;ruleSetVersion:string};
const money=new Intl.NumberFormat('vi-VN',{style:'currency',currency:'USD',currencyDisplay:'code',maximumFractionDigits:3});
const transitions:Record<string,string>={persistent:'Vẫn tồn tại',resolved:'Đã khắc phục',new:'Rủi ro mới',newly_evaluated:'Mới đủ dữ liệu đánh giá',needs_reassessment:'Cần đánh giá lại',target_removed:'Tài nguyên đã xóa',applicability_changed:'Thay đổi phạm vi áp dụng',evidence_lost:'Thiếu bằng chứng',incomparable:'Không tương thích'};
const changeLabel={added:'Thêm mới',removed:'Đã xóa',modified:'Đã chỉnh sửa'};
const propertyLabels:Record<string,string>={label:'Tên tài nguyên',resourceType:'Loại tài nguyên',kind:'Loại thành phần',placement:'Vị trí triển khai',availabilityRequirement:'Mức yêu cầu tính sẵn sàng',requiresEncryption:'Yêu cầu mã hóa',requiresRecovery:'Yêu cầu khôi phục',allowsPublicAccess:'Cho phép truy cập công khai',sourceId:'Nguồn',targetId:'Đích',type:'Loại kết nối'};
function displayValue(value:unknown) {
  if(value==null)return 'Chưa khai báo';
  if(typeof value==='object'&&'unit' in value&&'value' in value) {
    const quantity=value as {unit:string;value:string|null};
    return quantity.value===null?'Chưa biết':quantity.value+' '+unitLabel(quantity.unit);
  }
  if(typeof value==='object')return JSON.stringify(value,null,2);
  return configValueLabel(value);
}
function Properties({fields}:{fields:PropertyChange[]}) {
  return <dl className="compare-properties">{fields.map(item=><div key={item.field}><dt>{configCopy.get(item.field.split('.').at(-1)??item.field)?.label??usageCopy.get(item.field.split('.').at(-1)??item.field)?.label??propertyLabels[item.field]??item.field}</dt><dd><span>Trước</span><span className="compare-value">{displayValue(item.before)}</span><span>Sau</span><span className="compare-value">{displayValue(item.after)}</span></dd></div>)}</dl>;
}
function Preview({graph,label}:{graph:Graph;label:string}) {
  const {theme}=useTheme();const [src,setSrc]=useState('');const [error,setError]=useState(false);
  useEffect(()=>{let active=true;void renderGraph(graph,theme).then(canvas=>{if(active)setSrc(canvas.toDataURL());}).catch(()=>{if(active)setError(true);});return()=>{active=false;};},[graph,theme]);
  return error?<p role="alert">Không thể tạo ảnh xem trước.</p>:src?<img className="compare-preview" src={src} alt={label}/>:<p role="status">Đang tạo ảnh xem trước…</p>;
}
export function ComparisonDetails({result,allowToggle=false}:{result:Comparison;allowToggle?:boolean}) {
  const [view,setView]=useState('both');
  return <>
      {allowToggle&&<label>Chế độ xem sơ đồ<Select aria-label="Chế độ xem sơ đồ" value={view} onValueChange={setView}><option value="both">Đối chiếu hai bản</option><option value="baseline">Chỉ bản cơ sở</option><option value="candidate">Chỉ phương án</option></Select></label>}
      <div className={view==='both'?'compare-selectors':'compare-single'}>{([['Bản cơ sở',result.baseline],['Phương án',result.candidate]] as const).filter((_,index)=>view==='both'||view===(index===0?'baseline':'candidate')).map(([label,context])=><section key={label}><h3>{label} · R{context.revision}</h3><Preview graph={context.snapshot} label={label}/><p>{context.snapshot.region} · {money.format(Number(context.estimate.knownMonthlySubtotal))}/tháng</p><small>{context.estimate.coverage.priced} đã tính · {context.estimate.coverage.missing} chưa tính</small></section>)}</div>
      <section><h3>Thay đổi chi phí</h3><StatusBadge tone={result.cost.scope==='full'?'success':result.cost.scope==='matched'?'warning':'unknown'}>{result.cost.scope==='full'?'Tổng chi phí tương thích':result.cost.scope==='matched'?'Chỉ các nhóm giá chung đủ dữ liệu':'Chưa đủ dữ liệu so sánh'}</StatusBadge><p>{result.cost.knownMonthlyDelta===null?'Chưa xác định':money.format(Number(result.cost.knownMonthlyDelta))+'/tháng'}</p><p className="studio-hint">{result.cost.scope==='matched'?`${result.cost.matchedGroups} nhóm giá có thể đối chiếu. Chi phí còn thiếu nằm ngoài phép tính chênh lệch.`:'Hai bản được tính theo cùng bảng giá và kịch bản cơ sở.'}</p><details><summary>Ngữ cảnh giá và quy tắc</summary><small className="ap-code">{result.pricingSnapshotId} · {result.ruleSetVersion}</small></details></section>
      <section><h3>Thay đổi tài nguyên và kết nối ({result.changes.length})</h3>{!result.changes.length&&<p>Không có thay đổi cấu trúc.</p>}{result.changes.map(change=><details key={change.id}><summary>{change.label} · {changeLabel[change.change]}</summary><Properties fields={change.fields}/></details>)}</section>
      <section><h3>Thay đổi workload và yêu cầu</h3>{!result.workload.length&&!result.constraints.length?<p>Không có thay đổi.</p>:<><Properties fields={result.workload}/><Properties fields={result.constraints}/></>}</section>
      <section><h3>Thay đổi kết quả đánh giá</h3>{!result.findings.length&&<p>Không có thay đổi rủi ro được ghi nhận.</p>}{result.findings.map(item=><article className="review-card" key={item.fingerprint}><StatusBadge tone={item.change==='resolved'?'success':item.change==='new'?'danger':'warning'}>{transitions[item.change]??item.change}</StatusBadge><strong>{getEntity(result.candidate.snapshot,item.resourceId)?.label??getEntity(result.baseline.snapshot,item.resourceId)?.label??'Dự án'}</strong><p>{item.title}</p></article>)}</section>
  </>;
}
export function CompareDialog({projectId,token,versions,revision,onDismiss}:{projectId:string;token:string;versions:Version[];revision:number;onDismiss:()=>void}) {
  const [baseline,setBaseline]=useState(versions[0]?.id??'draft');const [candidate,setCandidate]=useState('draft');
  const [result,setResult]=useState<Comparison>();const [error,setError]=useState('');const [pending,setPending]=useState(false);
  function ref(value:string){return value==='draft'?{expectedRevision:revision}:{versionId:value};}
  function options(){return [<option key="draft" value="draft">{`Bản nháp · R${revision}`}</option>,...versions.map(version=><option key={version.id} value={version.id}>{`${version.name} · R${version.revision}`}</option>)];}
  async function compare(){setPending(true);setError('');setResult(undefined);try{setResult(await studioApi<Comparison>('/projects/'+projectId+'/compare',token,'POST',{baseline:ref(baseline),candidate:ref(candidate)}));}catch(err){setError(String(err));}finally{setPending(false);}}
  return <Modal titleId="compare-title" onDismiss={onDismiss}>{dismiss=><div className="compare-dialog-content">
    <header><h2 id="compare-title">So sánh kiến trúc</h2><Button onClick={dismiss} aria-label="Đóng so sánh">Đóng</Button></header>
    <div className="compare-selectors"><label>Bản cơ sở<Select aria-label="Bản cơ sở" value={baseline} onValueChange={value=>{setBaseline(value);setResult(undefined);}} disabled={pending}>{options()}</Select></label><label>Phương án<Select aria-label="Phương án" value={candidate} onValueChange={value=>{setCandidate(value);setResult(undefined);}} disabled={pending}>{options()}</Select></label></div>
    <Button variant="primary" disabled={pending||baseline===candidate} onClick={()=>void compare()}>{pending?'Đang so sánh…':'So sánh hai bản'}</Button>
    {error&&<p role="alert">{error}</p>}
    {result&&<>
      <ComparisonDetails result={result}/>
    </>}
  </div>}</Modal>;
}
export function ExportDialog({projectId,token,versions,revision,onDismiss}:{projectId:string;token:string;versions:Version[];revision:number;onDismiss:()=>void}) {
  const {theme}=useTheme();const [target,setTarget]=useState('draft');const [pending,setPending]=useState(false);const [error,setError]=useState('');
  async function run(format:'png'|'json'|'report') {setPending(true);setError('');try{const query=new URLSearchParams(target==='draft'?{expectedRevision:String(revision)}:{versionId:target});if(format==='report'){query.set('format','report');const report=await studioApi<unknown>('/projects/'+projectId+'/export?'+query,token);downloadBlob(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),'archpilot-analysis.json');}else{const graph=await studioApi<Graph>('/projects/'+projectId+'/export?'+query,token);await downloadGraph(graph,format,theme);}}catch(err){setError(String(err));}finally{setPending(false);}}
  return <Modal titleId="export-title" onDismiss={onDismiss}>{dismiss=><div className="review-content"><h2 id="export-title">Xuất kiến trúc</h2><label>Phiên bản xuất<Select aria-label="Phiên bản xuất" value={target} disabled={pending} onValueChange={setTarget}><option value="draft">{`Bản nháp · R${revision}`}</option>{versions.map(version=><option key={version.id} value={version.id}>{`${version.name} · R${version.revision}`}</option>)}</Select></label><p>PNG chứa toàn bộ sơ đồ. JSON chứa dữ liệu kiến trúc. Báo cáo JSON kèm kết quả phân tích đã lưu nếu có.</p>{error&&<p role="alert">{error}</p>}<div className="ap-dialog-actions"><Button onClick={dismiss}>Đóng</Button><Button disabled={pending} onClick={()=>void run('png')}>Tải PNG</Button><Button variant="primary" disabled={pending} onClick={()=>void run('json')}>Tải JSON</Button><Button disabled={pending} onClick={()=>void run('report')}>Tải báo cáo JSON</Button></div></div>}</Modal>;
}
