'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, StatusBadge } from '../design-system/components';
import { Modal } from '../design-system/modal';
import { ApiError, studioApi } from './api';
import { ComparisonDetails, type Comparison } from './compare-panel';
import type { Graph } from './types';

type Proposal = {
  id:string; status:'pending'|'applied'|'rejected'|'expired'; baseRevision:number; currentRevision:number;
  appliedRevision:number|null; expiresAt:string; baseline:Graph; candidate:Graph;
  context:{pricingSnapshotId:string;ruleSetVersion:string};
  summary?:{rationale?:string;assumptions?:string[]};
  impact:{comparison:Comparison;baselineEstimate:Comparison['baseline']['estimate'];candidateEstimate:Comparison['candidate']['estimate'];validation:{issues?:unknown[]}};
};
const statuses={pending:'Chờ duyệt',applied:'Đã áp dụng',rejected:'Đã từ chối',expired:'Đã hết hạn'};

export function ProposalDialog({projectId,token,runId,artifactId,revision,disabled,onApply,onRegenerate,onDismiss}:{projectId:string;token:string;runId:string;artifactId:string;revision:number;disabled:boolean;onApply:(id:string,revision:number,key:string)=>Promise<void>;onRegenerate:()=>Promise<void>;onDismiss:()=>void}) {
  const path='/projects/'+projectId+'/proposals';
  const [proposal,setProposal]=useState<Proposal>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [decision,setDecision]=useState<'apply'|'reject'>();
  const [staleConflict,setStaleConflict]=useState(false);
  const keys=useRef({apply:crypto.randomUUID(),reject:crypto.randomUUID()});
  useEffect(()=>{
    let live=true;
    void studioApi<Proposal>(path+'/preview',token,'POST',{runId,artifactId}).then(value=>{if(live)setProposal(value);}).catch(()=>{if(live)setError('Không thể tải đề xuất đã lưu.');});
    return()=>{live=false;};
  },[path,token,runId,artifactId]);
  const stale=!!proposal&&(staleConflict||proposal.baseRevision!==revision||proposal.baseRevision!==proposal.currentRevision);
  async function decide() {
    if(!proposal||!decision||busy)return;
    setBusy(true);setError('');
    try {
      if(decision==='apply') {
        await onApply(proposal.id,proposal.baseRevision,keys.current.apply);
        setProposal({...proposal,status:'applied',appliedRevision:proposal.baseRevision+1});
      } else {
        await studioApi(path+'/'+proposal.id+'/reject',token,'POST',{},keys.current.reject);
        setProposal({...proposal,status:'rejected'});
      }
      setDecision(undefined);
    } catch(err) {
      if(err instanceof ApiError&&err.status===409) {
        setStaleConflict(true);
        setDecision(undefined);
        void studioApi<Proposal>(path+'/'+proposal.id,token).then(setProposal).catch(()=>{});
        setError('Đề xuất hoặc bản nháp đã thay đổi. Hãy kiểm tra trạng thái và tạo đề xuất mới nếu cần.');
      } else setError('Không thể xác nhận quyết định. Hãy thử lại để kiểm tra kết quả.');
    } finally {setBusy(false);}
  }
  async function regenerate() {
    setBusy(true);setError('');
    try {await onRegenerate();}
    catch {setError('Không thể tải bản nháp mới nhất. Hãy thử lại.');}
    finally {setBusy(false);}
  }
  return <Modal titleId="proposal-title" onDismiss={onDismiss} dismissDisabled={busy}>{dismiss=><div className="compare-dialog-content">
    <header><div><h2 id="proposal-title">Duyệt đề xuất kiến trúc</h2><p className="studio-hint">Kiểm tra phương án trước khi thay đổi bản nháp.</p></div><Button disabled={busy} onClick={dismiss}>Đóng</Button></header>
    {error&&<p role="alert" className="error">{error}</p>}
    {!proposal&&!error&&<p role="status">Đang tải đề xuất…</p>}
    {proposal&&<>
      <div className="studio-actions"><StatusBadge tone={proposal.status==='applied'?'success':proposal.status==='pending'&&!stale?'info':'warning'}>{statuses[proposal.status]}</StatusBadge><small>Bản cơ sở R{proposal.baseRevision} · Bản nháp R{revision}</small></div>
      {proposal.status==='applied'&&<p role="status">Đã áp dụng vào bản nháp R{proposal.appliedRevision}.</p>}
      {proposal.status==='pending'&&stale&&<p role="alert">Bản nháp đã thay đổi kể từ khi tạo đề xuất. Hãy tạo lại phương án trên bản mới.</p>}
      {proposal.status==='pending'&&disabled&&!busy&&<p className="studio-hint">Lưu mọi thay đổi trước khi áp dụng.</p>}
      <p className="studio-hint">Hết hạn {new Date(proposal.expiresAt).toLocaleString('vi-VN')}. Chi phí và đánh giá dựa trên dữ liệu đã ghi nhận khi tạo đề xuất.</p>
      {proposal.summary?.rationale&&<section><h3>Mục tiêu đề xuất</h3><p>{proposal.summary.rationale}</p>{Boolean(proposal.summary.assumptions?.length)&&<><h4>Giả định và điều kiện</h4><ul>{proposal.summary.assumptions?.map((item,index)=><li key={index}>{item}</li>)}</ul></>}</section>}
      <ComparisonDetails allowToggle result={{...proposal.impact.comparison,baseline:{snapshot:proposal.baseline,revision:proposal.baseRevision,estimate:proposal.impact.baselineEstimate},candidate:{snapshot:proposal.candidate,revision:proposal.baseRevision,estimate:proposal.impact.candidateEstimate},pricingSnapshotId:proposal.context.pricingSnapshotId,ruleSetVersion:proposal.context.ruleSetVersion}}/>
      {Boolean(proposal.impact.validation.issues?.length)&&<p className="studio-hint">Phương án có cảnh báo hoặc dữ liệu cần bổ sung. Xem kết quả đánh giá trước khi áp dụng.</p>}
      <p className="studio-hint">Quyết định chỉ cập nhật bản thiết kế trong ArchPilot.</p>
      {decision?<section className="review-card"><h3>{decision==='apply'?'Xác nhận áp dụng đề xuất':'Xác nhận từ chối đề xuất'}</h3><p>{decision==='apply'?'Bản nháp sẽ chuyển sang phương án đã xem trước.':'Đề xuất sẽ được đóng và bản nháp giữ nguyên.'}</p><div className="ap-dialog-actions"><Button disabled={busy} onClick={()=>setDecision(undefined)}>Quay lại</Button><Button variant="primary" disabled={busy||(decision==='apply'&&(stale||disabled))} onClick={()=>void decide()}>{busy?'Đang xử lý…':'Xác nhận'}</Button></div></section>:<div className="ap-dialog-actions">
        {proposal.status==='pending'&&<><Button disabled={busy} onClick={()=>setDecision('reject')}>Từ chối</Button><Button variant="primary" disabled={busy||stale||disabled} onClick={()=>setDecision('apply')}>Áp dụng đề xuất</Button></>}
        {(stale||proposal.status==='expired'||proposal.status==='rejected')&&<Button disabled={disabled||busy} onClick={()=>void regenerate()}>Tạo lại đề xuất</Button>}
      </div>}
    </>}
  </div>}</Modal>;
}
