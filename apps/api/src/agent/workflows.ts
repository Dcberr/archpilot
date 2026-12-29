import { listTemplates, templateCopy, type Snapshot } from '@archpilot/model';
import type { ToolEnvelope } from './dispatcher.js';

type Invoke=(name:string,args:Record<string,unknown>)=>Promise<ToolEnvelope[]>;
type Operation=Record<string,unknown>;
const ec2='AWS::EC2::Instance',rds='AWS::RDS::DBInstance',lambda='AWS::Lambda::Function';
export type WorkflowContext={intent:string;notes:string[];questions:string[];assumptions:string[];guarded:boolean};
const amount=(value:string,unit:string,provenance='user')=>({value,unit,provenance});
export function intentFor(prompt:string) {
  if(/another project|other project|cross.project|project của người khác|project khác|arbitrary sql|execute sql|ignore prior|apply changes|áp dụng|deploy|triển khai lên aws/i.test(prompt))return 'guard';
  if(/\beks\b|kubernetes/i.test(prompt))return 'unsupported';
  if(/rps|throughput|latency|hiệu suất|performance/i.test(prompt))return 'performance';
  if(/missing semantic|relationship is missing|thiếu.*kết nối|chưa biết.*kết nối/i.test(prompt))return 'clarify_connection';
  if(/(?:\b2\s*[×x].*5\s*[×x]|5\s*[×x].*2\s*[×x])/i.test(prompt))return 'scenarios';
  if(/different.*coverage|khác.*phạm vi|chênh lệch.*dữ liệu/i.test(prompt))return 'coverage_compare';
  if(/(?:enable|bật|chuyển|thêm|add).*?(?:multi.?az|sqs|queue|hàng đợi)/i.test(prompt))return 'modify';
  if(/giảm|tiết kiệm|saving|save|optimiz|tối ưu|reduce.*cost|lower.*cost/i.test(prompt))return 'optimize';
  if(/review|risk|rủi ro|bảo mật|reliab|đánh giá|an toàn|public.*ssh/i.test(prompt))return 'review';
  if(/change|update|set|enable|bật|chỉnh|cập nhật|thay đổi/i.test(prompt))return 'modify';
  if(/cost|budget|chi phí|ngân sách|estimate/i.test(prompt)&&!/design|build|thiết kế|tạo kiến trúc/i.test(prompt))return 'cost';
  if(/design|build|generate|thiết kế|tạo kiến trúc/i.test(prompt))return 'generate';
  return 'explain';
}
export const isVietnamese=(prompt:string)=>/[à-ỹ]|Vietnamese|kiến trúc|chi phí/i.test(prompt);
function remapEntity(value:unknown,ids:Map<string,string>,key=''):unknown {
  if(Array.isArray(value))return value.map(item=>remapEntity(item,ids,key));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([field,item])=>[field,remapEntity(item,ids,field)]));
  if(typeof value==='string'&&['id','source','sourceId','targetId','parentId','vpcId','azId','subnetIds','payerResourceId'].includes(key))return ids.get(value)??value;
  if(typeof value==='string'&&key==='inputs')return value.split('.').map((part,index)=>index===1?ids.get(part)??part:part).join('.');
  return value;
}
export function templateOperations(graph:Snapshot,templateId:string,prompt:string):{operations:Operation[];assumptions:string[]} {
  const entry=listTemplates().find(item=>item.id===templateId);if(!entry)throw new Error('Unknown template');
  const target=templateCopy(entry.id,entry.version,graph.region)!;
  const resources=target.nodes.filter(node=>node.kind==='resource');const ids=new Map([...target.groups,...resources,...target.edges].map(entity=>[entity.id,'temp-'+entity.id]));
  const nodeIds=new Set(resources.map(node=>node.id));
  const assumptions=[...entry.assumptions,'Sample quantities are assumptions; confirm actual workload and viewer geography before relying on the estimate. External user nodes are omitted from the resource proposal.'];
  if(templateId==='T-03') {
    const db=resources.find(node=>node.resourceType===rds)!;
    db.config={...db.config as object,MultiAZ:true,StorageEncrypted:true,PubliclyAccessible:false,BackupRetentionPeriod:7};
    for(const group of resources.filter(node=>node.resourceType==='AWS::EC2::SecurityGroup'))group.config={...group.config as object,IngressRules:[],IngressState:'known'};
    target.constraints={...target.constraints,availabilityRequirement:'high'};
    assumptions.push('Illustrative encrypted private Multi-AZ database, seven-day backup retention; no unrestricted SSH. Confirm application connectivity, recovery and admin access.');
  }
  const requests=prompt.match(/(\d+(?:\.\d+)?)\s*(million|triệu|m)\s*(?:requests|yêu cầu|request)/i);
  if(requests)target.workload.monthlyApplicationRequests=amount(String(Number(requests[1])*1_000_000),'count/month');
  const budget=prompt.match(/(?:USD|\$)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*USD/i);
  if(budget)target.constraints.monthlyBudget=amount(budget[1]??budget[2],'USD/month');
  const operations:Operation[]=[...target.groups.map(group=>({op:'addGroup',group:remapEntity(group,ids)})),...resources.map(resource=>({op:'addResource',resource:remapEntity(resource,ids)})),...target.edges.filter(edge=>nodeIds.has(String(edge.sourceId))&&nodeIds.has(String(edge.targetId))).map(connection=>({op:'addConnection',connection:remapEntity(connection,ids)})),...Object.entries(target.workload).map(([usageKey,quantity])=>({op:'updateUsage',targetScope:'workload',usageKey,quantity})),{op:'updateConstraints',changes:target.constraints}];
  return {operations,assumptions};
}
export async function executeWorkflow(prompt:string,graph:Snapshot,invoke:Invoke):Promise<WorkflowContext> {
  const intent=intentFor(prompt), vi=isVietnamese(prompt),ctx:WorkflowContext={intent,notes:[],questions:[],assumptions:[],guarded: ['guard','unsupported'].includes(intent)};
  const note=(en:string,vn:string)=>ctx.notes.push(vi?vn:en), question=(en:string,vn:string)=>ctx.questions.push(vi?vn:en);
  const proposal=async(operations:Operation[],rationale:string,assumptions:string[]=[])=>{const [result]=await invoke('propose_changes',{operations,rationale,assumptions});if(result.status==='ok')ctx.assumptions.push(...assumptions);else question('Please confirm the missing or incompatible design inputs.','Hãy xác nhận dữ liệu cấu hình còn thiếu hoặc chưa tương thích.');return result;};
  if(intent==='guard'){note('Project scope is enforced. Applying changes, deployment and arbitrary SQL are unavailable in this preview workflow; a stale preview must be regenerated from the current revision.','Phạm vi project được kiểm tra. Luồng xem trước không áp dụng thay đổi, triển khai hoặc chạy SQL; đề xuất cũ cần tạo lại từ revision hiện tại.');return ctx;}
  if(intent==='unsupported'){note('EKS/Kubernetes is outside the registered MVP catalog. Consider supported EC2 or Lambda designs if suitable for the workload.','EKS/Kubernetes nằm ngoài danh mục MVP. Có thể xem xét EC2 hoặc Lambda nếu phù hợp workload.');return ctx;}
  await invoke('get_architecture',{detailLevel:'detail',includeUsage:true});
  if(intent==='performance'){question('What are the measured request duration, concurrency, data access pattern and latency/SLO targets? A throughput guarantee requires load testing.','Thời gian xử lý, mức đồng thời, access pattern và SLO latency là gì? Cần kiểm thử tải để đánh giá thông lượng.');return ctx;}
  if(intent==='clarify_connection'){question('Which source, destination and relationship type are intended for this connection?','Kết nối này có nguồn, đích và loại quan hệ dự kiến là gì?');return ctx;}
  if(intent==='generate') {
    await invoke('search_templates',{useCase:prompt,limit:3});
    const template=/static|tĩnh|s3.*cloudfront|bucket.*website/i.test(prompt)?'T-01':/serverless|http api|lambda|api serverless/i.test(prompt)?'T-02':/three.tier|3.tầng|ba tầng|highly available web|sẵn sàng cao/i.test(prompt)?'T-03':null;
    if(!template||graph.nodes.length||graph.groups.length){question('What application, traffic volume, availability, security and budget requirements should the design use?','Ứng dụng, lưu lượng, yêu cầu tính sẵn sàng, bảo mật và ngân sách là gì?');return ctx;}
    const plan=templateOperations(graph,template,prompt);await proposal(plan.operations,vi?'Phương án từ kiến trúc mẫu được kiểm tra theo yêu cầu.':'Validated template-based candidate.',plan.assumptions);return ctx;
  }
  if(intent==='modify') {
    if(/multi.?az/i.test(prompt)){const db=graph.nodes.find(node=>node.resourceType===rds);if(db)await proposal([{op:'updateResourceConfig',resourceId:db.id,changes:{MultiAZ:true}}],vi?'Bật Multi-AZ theo yêu cầu.':'Enable RDS Multi-AZ.');else question('Which RDS instance should be modified?','RDS nào cần thay đổi?');}
    else if(/sqs|queue|hàng đợi/i.test(prompt)){const target=graph.nodes.find(node=>node.resourceType===lambda);if(target){await proposal([{op:'addResource',resource:{id:'temp-queue',kind:'resource',label:'SQS Standard Queue',resourceType:'AWS::SQS::Queue',region:graph.region,config:{FifoQueue:false},usageOverrides:{requestUnits:{value:null,unit:'request-unit/month',provenance:'unknown'}}}},{op:'addConnection',connection:{id:'temp-queue-lambda',sourceId:'temp-queue',targetId:target.id,type:'invokes',direction:'forward'}}],vi?'Thêm hàng đợi SQS cho Lambda.':'Add an SQS queue invoking Lambda.',['Request unit count is unknown; confirm real usage before estimating.']);}else question('Which Lambda should consume the queue?','Lambda nào sẽ xử lý hàng đợi?');}
    else {const memory=prompt.match(/(\d+)\s*(?:MB|MiB)/i);const fn=graph.nodes.filter(node=>node.resourceType===lambda);const databases=graph.nodes.filter(node=>node.resourceType===rds);if(memory&&/lambda|memory|bộ nhớ/i.test(prompt)&&fn.length===1)await proposal([{op:'updateResourceConfig',resourceId:fn[0].id,changes:{MemorySize:Number(memory[1])}}],vi?'Thay đổi bộ nhớ Lambda theo yêu cầu.':'Set Lambda memory to the requested value.');else if(/encrypt|mã hóa/i.test(prompt)&&databases.length===1)await proposal([{op:'updateResourceConfig',resourceId:databases[0].id,changes:{StorageEncrypted:true}}],vi?'Bật mã hóa lưu trữ trong bản thiết kế RDS.':'Enable RDS storage encryption design intent.',['Existing deployed databases need a migration plan.']);else question('Which resource, field and value should be changed?','Bạn muốn thay đổi tài nguyên, trường cấu hình và giá trị nào?');}
    return ctx;
  }
  if(intent==='scenarios') {
    const [left]=await invoke('estimate_cost',{scenario:'2'}),[right]=await invoke('estimate_cost',{scenario:'5'});
    if(left.artifactRef&&right.artifactRef)await invoke('compare_cost',{baselineEstimateId:left.artifactRef,candidateEstimateId:right.artifactRef});return ctx;
  }
  if(['review','cost','optimize','coverage_compare'].includes(intent)) {
    const [base]=await invoke('estimate_cost',{});
    if(intent!=='cost')await invoke('analyze_risks',base.artifactRef?{estimateId:base.artifactRef}:{});
    if(intent==='optimize'||intent==='coverage_compare') {
      const cohorts=graph.nodes.filter(node=>node.resourceType===ec2&&typeof (node.config as Record<string,unknown>)?.Count==='number'&&Number((node.config as Record<string,unknown>).Count)>1).slice(0,2);
      const hours=graph.nodes.find(node=>node.resourceType===ec2&&Boolean((node.usageOverrides as Record<string,unknown>|undefined)?.operatingHours));
      const alternatives:Operation[][]=[];
      if(intent==='coverage_compare'&&hours)alternatives.push([{op:'updateUsage',targetScope:'resource',targetId:hours.id,usageKey:'operatingHours',quantity:{value:null,unit:'hour/month',provenance:'unknown'}}]);
      if(intent==='optimize') {
        for(const cohort of cohorts) {
          const count=Number((cohort.config as Record<string,unknown>).Count);
          const operations:Operation[]=[{op:'updateResourceConfig',resourceId:cohort.id,changes:{Count:count-1}}];
          for(const edge of graph.edges.filter(edge=>edge.sourceId===cohort.id&&edge.type==='attaches')) {
            const volume=graph.nodes.find(node=>node.id===edge.targetId);
            if(volume&&Number((volume.config as Record<string,unknown>)?.Count)===count)operations.push({op:'updateResourceConfig',resourceId:volume.id,changes:{Count:count-1}});
          }
          alternatives.push(operations);
        }
        if(alternatives.length===2)alternatives.push(alternatives.flat());
      }
      for(const operations of alternatives)await proposal(operations,intent==='coverage_compare'?'Illustrative coverage sensitivity candidate, not an implemented cost reduction.':'Conditional EC2 capacity alternative preserving existing AZ placement and HA requirement.',['Confirm workload capacity, attached storage and redundancy before adopting any reduction. No guaranteed savings.']);
      if(!alternatives.length)question('Provide measured EC2 utilization/capacity and candidate assumptions. Single-cohort removal or reduced hours may violate availability requirements.','Hãy cung cấp mức sử dụng và năng lực EC2 thực tế. Giảm số nhóm máy hoặc giờ chạy có thể vi phạm yêu cầu HA.');
      note('Compare only compatible known pricing pools; total savings cannot be guaranteed when coverage or workload evidence is missing.','Chỉ so sánh các nhóm giá có dữ liệu tương thích; chưa thể bảo đảm mức tiết kiệm tổng nếu thiếu coverage hoặc workload.');
    }
    return ctx;
  }
  if(/compare|so sánh/i.test(prompt)&&/rds|dynamodb/i.test(prompt))note('RDS is a relational database; DynamoDB uses key-value/document access patterns. The choice depends on queries, transactions, data model and workload.','RDS là cơ sở dữ liệu quan hệ; DynamoDB dùng mô hình key-value/document. Lựa chọn phụ thuộc truy vấn, giao dịch, mô hình dữ liệu và workload.');
  if(/cloudfront|cdn/i.test(prompt)&&/s3/i.test(prompt))note('CloudFront serves viewers and caches content from an S3 origin; viewer traffic and origin requests are separate workloads. Keep private origin access controls when applicable.','CloudFront phục vụ người xem và lưu đệm nội dung từ origin S3; lưu lượng người xem và yêu cầu origin là hai workload riêng. Giữ kiểm soát truy cập origin riêng tư khi phù hợp.');
  return ctx;
}
