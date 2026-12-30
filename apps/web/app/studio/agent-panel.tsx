'use client';
import { useEffect, useRef, useState } from 'react';
import { Button, StatusBadge } from '../design-system/components';
import { studioApi } from './api';
import { ProposalDialog } from './proposal-dialog';

type Evidence={kind:string;id:string;data:unknown};
type Citation={citationId:string;title:string;url:string;excerpt:string;sourceVersion:string};
type Result={answer?:string;questions?:string[];assumptions?:string[];citations?:Citation[];evidence?:Evidence[];status?:string;message?:string;code?:string};
type Run={id:string;conversationId:string;revision:number;status:string;input:{message:string};result:Result|null;model:string;provider:string;knowledgeIndexVersion:string|null};
const active=(run?:Run)=>Boolean(run&&['queued','running'].includes(run.status));
const toolLabels:Record<string,string>={get_architecture:'Đọc kiến trúc',search_service_catalog:'Tra danh mục dịch vụ',search_aws_docs:'Tìm nguồn AWS',search_templates:'Tìm mẫu kiến trúc',estimate_cost:'Tính chi phí',explain_cost_item:'Giải thích chi phí',compare_cost:'So sánh chi phí',analyze_risks:'Đánh giá rủi ro',get_finding_details:'Đọc bằng chứng',compare_reviews:'So sánh đánh giá',validate_architecture:'Kiểm tra thiết kế',propose_changes:'Tạo phương án xem trước'};
const prompts=['Giải thích kiến trúc này','Đánh giá bảo mật và độ tin cậy','Tìm cơ hội tối ưu chi phí','Thiết kế một HTTP API serverless'];
const money=new Intl.NumberFormat('vi-VN',{style:'currency',currency:'USD',currencyDisplay:'code',maximumFractionDigits:3});
function EvidenceCard({evidence,projectId,runId,token,onPreview}:{evidence:Evidence;projectId:string;runId:string;token:string;onPreview:()=>void}) {
  const data=evidence.data as Record<string,unknown>;const [artifact,setArtifact]=useState<unknown>();const [error,setError]=useState('');
  const label:Record<string,string>={architecture:'Ngữ cảnh kiến trúc',estimate:'Chi phí đã tính',review:'Kết quả đánh giá',proposal:'Phương án xem trước',costComparison:'So sánh chi phí',reviewComparison:'So sánh kết quả đánh giá'};
  const coverage=data?.coverage as {priced?:number;missing?:number;fail?:number;unknown?:number}|undefined;
  const candidateEstimate=data?.candidateEstimate as {status?:string;knownMonthlySubtotal?:string;coverage?:{missing:number}}|undefined;
  const cost=data?.cost as {knownMonthlyDelta?:string|null;scope?:string}|undefined;
  return <article className="review-card agent-evidence"><h4>{label[evidence.kind]??'Kết quả công cụ'}</h4>
    {evidence.kind==='architecture'&&<small>{String(data.region)} · {String(data.nodeCount)} tài nguyên · {String(data.edgeCount)} kết nối</small>}
    {evidence.kind==='estimate'&&<><strong>{data.status==='unavailable'?'Chưa đủ dữ liệu':money.format(Number(data.knownMonthlySubtotal))+'/tháng'}</strong><small>{coverage?.priced} hạng mục đã tính · {coverage?.missing} chưa tính</small></>}
    {evidence.kind==='review'&&<><StatusBadge tone={coverage?.fail?'danger':'info'}>{coverage?.fail??0} rủi ro · {coverage?.unknown??0} chưa đủ dữ liệu</StatusBadge>{Array.isArray(data.findings)&&data.findings.slice(0,5).map((finding,index)=><p key={index}><strong>{finding.resourceLabel??'Dự án'}</strong><br/>{finding.title}</p>)}</>}
    {evidence.kind==='proposal'&&<><StatusBadge tone="info">Bản xem trước</StatusBadge><p>{String(data.rationale??'')}</p><p>{Array.isArray(data.changes)?data.changes.length:0} thay đổi cấu trúc · {cost?.knownMonthlyDelta!=null?money.format(Number(cost.knownMonthlyDelta))+'/tháng':'Chênh lệch chi phí chưa xác định'}</p>{Array.isArray(data.changes)&&data.changes.length>0&&<ul>{data.changes.slice(0,5).map((change,index)=><li key={index}>{change.label} · {change.change==='added'?'Thêm mới':change.change==='removed'?'Đã xóa':'Đã chỉnh sửa'}</li>)}</ul>}{cost?.scope==='matched'&&<small>Chênh lệch chỉ tính trên phạm vi giá chung đủ dữ liệu.</small>}{candidateEstimate?.knownMonthlySubtotal!==undefined&&candidateEstimate.status!=='unavailable'&&<small>{money.format(Number(candidateEstimate.knownMonthlySubtotal))}/tháng đã tính · {candidateEstimate.coverage?.missing} chưa tính</small>}<small>Phương án đã được kiểm tra trong phạm vi thiết kế.</small><Button onClick={onPreview}>Xem và duyệt đề xuất</Button></>}
    {evidence.kind==='costComparison'&&<p>{data.knownMonthlyDelta!=null?money.format(Number(data.knownMonthlyDelta))+'/tháng':'Chênh lệch chưa xác định'} · {data.scope==='full'?'Tổng tương thích':data.scope==='matched'?'Phạm vi chung':'Chưa đủ dữ liệu'}</p>}
    <details><summary>Chi tiết kỹ thuật</summary><pre className="ap-code">{JSON.stringify(data,null,2)}</pre><Button variant="ghost" onClick={()=>void studioApi<unknown>('/projects/'+projectId+'/agent/runs/'+runId+'/artifacts/'+evidence.id,token).then(setArtifact).catch(()=>setError('Không thể tải bằng chứng.'))}>Xem dữ liệu đã lưu</Button>{error&&<small role="alert">{error}</small>}{artifact!==undefined&&<pre className="ap-code">{JSON.stringify(artifact,null,2)}</pre>}</details>
  </article>;
}
export function AgentPanel({projectId,token,revision,disabled,selectedId,selectedLabel,onApply,onRefresh}:{projectId:string;token:string;revision:number;disabled:boolean;selectedId?:string;selectedLabel?:string;onApply:(id:string,revision:number,key:string)=>Promise<void>;onRefresh:()=>Promise<void>}) {
  const [runs,setRuns]=useState<Run[]>([]);const [message,setMessage]=useState('');const [sending,setSending]=useState(false);const [error,setError]=useState('');const [progress,setProgress]=useState('');
  const [review,setReview]=useState<{run:Run;artifactId:string}>();
  const request=useRef<{message:string;revision:number;key:string}|null>(null);
  const current=runs.at(-1);const runId=active(current)?current!.id:undefined;const path='/projects/'+projectId+'/agent';
  const update=(run:Run)=>setRuns(previous=>{const found=previous.some(item=>item.id===run.id);return found?previous.map(item=>item.id===run.id?run:item):[...previous,run].slice(-20);});
  useEffect(()=>{let live=true;void studioApi<{items:Run[]}>(path+'/messages',token).then(value=>{if(live)setRuns(previous=>previous.length?previous:value.items);}).catch(()=>{if(live)setError('Không thể tải lịch sử trợ lý.');});return()=>{live=false;};},[path,token]);
  useEffect(()=>{
    if(!runId)return;const controller=new AbortController();let cursor='0';
    async function monitor(){
      while(!controller.signal.aborted){
        try {
          const response=await fetch('/api/v1'+path+'/runs/'+runId+'/events',{headers:{Authorization:'Bearer '+token,'Last-Event-ID':cursor},signal:controller.signal,cache:'no-store'});
          if(!response.ok||!response.body)throw new Error('Stream unavailable');
          const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
          try{for(;;){const chunk=await reader.read();if(chunk.done)break;buffer+=decoder.decode(chunk.value,{stream:true});const parts=buffer.split('\n\n');buffer=parts.pop()??'';for(const event of parts){const id=event.match(/^id: (.+)$/m)?.[1];if(id)cursor=id;const type=event.match(/^event: (.+)$/m)?.[1];const data=event.match(/^data: (.+)$/m)?.[1];if(!data)continue;const payload=JSON.parse(data);if(type==='tool.started')setProgress(toolLabels[payload.toolName]??'Đang xử lý công cụ');else if(type==='progress')setProgress(payload.message);else if(type==='run.started')setProgress('Đang xử lý với model local…');}}}finally{await reader.cancel().catch(()=>{});}
        }catch{if(controller.signal.aborted)return;setProgress('Đang kết nối lại…');}
        try{const updated=await studioApi<Run>(path+'/runs/'+runId,token);if(controller.signal.aborted)return;update(updated);if(!active(updated)){setProgress('');return;}}catch{if(controller.signal.aborted)return;}
        await new Promise(resolve=>setTimeout(resolve,700));
      }
    }
    void monitor();return()=>controller.abort();
  },[runId,path,token]);
  async function send(){
    if(disabled||sending||active(current)||!message.trim())return;
    setSending(true);setError('');const text=message.trim();
    if(request.current?.message!==text||request.current.revision!==revision)request.current={message:text,revision,key:crypto.randomUUID()};
    try{const result=await studioApi<Run>(path+'/messages',token,'POST',{message:text,expectedRevision:revision,selectedResourceIds:selectedId?[selectedId]:[],conversationId:current?.conversationId},request.current.key);update(result);setMessage('');request.current=null;setProgress('Đang chờ xử lý…');}catch(error){setError(String(error));}finally{setSending(false);}
  }
  async function cancel(){if(!current)return;try{update(await studioApi<Run>(path+'/runs/'+current.id+'/cancel',token,'POST',{}));setProgress('');}catch(error){setError(String(error));}}
  return <details className="agent-panel"><summary><span className="studio-section-title">Trợ lý kiến trúc AI</span></summary><div className="studio-section-content agent-content">
    <div className="agent-context"><StatusBadge tone="info">R{revision}</StatusBadge>{selectedLabel&&<StatusBadge tone="info">{selectedLabel}</StatusBadge>}{current&&<small>{current.provider==='mock'?'Chế độ kiểm thử fixture':`${current.provider} · ${current.model}`}</small>}</div>
    {!runs.length&&<><p className="studio-hint">Đặt câu hỏi về kiến trúc, chi phí hoặc rủi ro. Trợ lý đọc bản đã lưu và cung cấp nguồn tham khảo.</p><div className="agent-prompts">{prompts.map(prompt=><Button variant="ghost" key={prompt} onClick={()=>setMessage(prompt)}>{prompt}</Button>)}</div></>}
    <div className="agent-history" aria-label="Hội thoại trợ lý">{runs.map(run=><article key={run.id} className="agent-turn"><div className="agent-message user"><small>Bạn · R{run.revision}</small><p>{run.input.message}</p></div><div className="agent-message assistant"><small>Trợ lý · {run.provider==='mock'?'Fixture':run.model}</small>
      {run.revision!==revision&&<StatusBadge tone="warning">Bản thiết kế đã thay đổi</StatusBadge>}
      {run.status==='completed'?<><p>{run.result?.answer}</p>{run.result?.status==='partial'&&<StatusBadge tone="unknown">Câu trả lời một phần</StatusBadge>}{run.result?.questions?.map((item,index)=><p key={index}>{item}</p>)}{run.result?.assumptions?.length?<details><summary>Giả định</summary><ul>{run.result.assumptions.map((item,index)=><li key={index}>{item}</li>)}</ul></details>:null}{run.result?.evidence?.map(item=><EvidenceCard key={item.id} evidence={item} projectId={projectId} runId={run.id} token={token} onPreview={()=>setReview({run,artifactId:item.id})}/>)}{run.result?.citations?.length?<details><summary>Nguồn tham khảo ({run.result.citations.length})</summary><ul>{run.result.citations.map(citation=><li key={citation.citationId}><a href={citation.url} target="_blank" rel="noreferrer">{citation.title} ↗</a><small>{citation.excerpt}</small></li>)}</ul></details>:null}</>:run.status==='cancelled'?<p>Đã hủy yêu cầu.</p>:run.status==='failed'?<p role="alert">{run.result?.message??'Yêu cầu không hoàn tất. Hãy thử lại.'}</p>:<p role="status">{run.id===runId?progress||'Đang xử lý…':'Đang chờ xử lý…'}</p>}
    </div></article>)}</div>
    {error&&<p role="alert" className="error">{error}</p>}
    <label>Hỏi trợ lý<textarea aria-label="Tin nhắn trợ lý" rows={3} value={message} maxLength={3000} placeholder="Ví dụ: RDS này có đáp ứng yêu cầu HA không?" onChange={event=>setMessage(event.target.value)}/></label>
    <div className="studio-actions"><Button variant="primary" disabled={disabled||sending||active(current)||!message.trim()} onClick={()=>void send()}>{sending?'Đang gửi…':'Gửi yêu cầu'}</Button>{active(current)&&<Button onClick={()=>void cancel()}>Hủy yêu cầu</Button>}</div>{disabled&&<small>Lưu bản nháp trước khi gửi yêu cầu.</small>}
  {review&&<ProposalDialog projectId={projectId} token={token} runId={review.run.id} artifactId={review.artifactId} revision={revision} disabled={disabled} onApply={onApply} onDismiss={()=>setReview(undefined)} onRegenerate={async()=>{await onRefresh();setMessage(review.run.input.message);setReview(undefined);}}/>}
  </div></details>;
}
