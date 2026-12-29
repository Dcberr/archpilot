import assert from 'node:assert/strict';
import { pool } from './database.mjs';
import { activeIndex, retrieve } from '../apps/api/src/agent/retrieval.ts';
const cases=[
  ['RDS MultiAZ standby high availability','aws-rds-ha'],['RDS mã hóa dữ liệu','aws-rds-encryption'],
  ['private S3 bucket Block Public Access','aws-s3'],['SSH public ingress nhóm bảo mật','aws-security-flow'],
  ['CloudFront cache viewer geography','aws-cloudfront'],['giảm chi phí ngân sách bậc giá','aws-cost-budget'],
];
try {
  for(const provider of ['fixture','ollama']) {
    const index=await activeIndex(pool,provider);assert.ok(index);
    let hits=0;
    for(const [query,expected] of cases){const result=await retrieve(pool,index,'http://127.0.0.1:11434',query,[],[],3,AbortSignal.timeout(30_000));const ids=result.results.map(item=>item.sourceId);const hit=ids.includes(expected);if(hit)hits++;console.log(JSON.stringify({provider,query,expected,ids,hit}));}
    const filter=await retrieve(pool,index,'http://127.0.0.1:11434','S3 RDS encryption',['rds'],['security'],3,AbortSignal.timeout(30_000));assert.ok(filter.results.every(item=>['aws-rds-encryption','aws-security-flow'].includes(item.sourceId)));
    const empty=await retrieve(pool,index,'http://127.0.0.1:11434','unrelated',['unknown'],[],3,AbortSignal.timeout(30_000));assert.equal(empty.status,'empty');
    console.log('Retrieval recall@3',provider,hits+'/'+cases.length);assert.equal(hits,cases.length);
  }
}finally{await pool.end();}
