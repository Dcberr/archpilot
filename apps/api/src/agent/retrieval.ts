import type { Pool } from 'pg';
import { fixtureEmbedding, fuseRankings, conflictingClaims, ollamaEmbeddings, ollamaModel, vectorLiteral, words, type Citation, type KnowledgeChunk } from '@archpilot/model';

export type Index = {id:string;provider:'fixture'|'ollama';dimension:number;manifest:{model:string;digest:string;version:string}};
export async function activeIndex(pool:Pool,provider:'fixture'|'ollama'):Promise<Index|undefined> {
  return (await pool.query('SELECT v.id,v.provider,v.dimension,v.manifest FROM knowledge_index_pointers p JOIN knowledge_index_versions v ON v.id=p.index_id WHERE p.provider=$1 AND v.provider=$1',[provider])).rows[0];
}
export async function retrieve(pool:Pool,index:Index|undefined,origin:string,query:string,serviceTags:string[]=[],pillarTags:string[]=[],limit=6,signal?:AbortSignal) {
  if(!index)return {status:'unavailable',results:[],knowledgeIndexVersion:null,conflicts:[]};
  const aliases:Record<string,string>={'mã hóa':'encryption StorageEncrypted KMS','sao lưu':'backup retention','vùng sẵn sàng':'MultiAZ availability zone','chi phí':'cost pricing','ngân sách':'budget','bậc giá':'tier','nhóm bảo mật':'security group ingress','công khai':'public access','cân bằng tải':'ALB load balancer','hàng đợi':'SQS queue','bộ nhớ đệm':'cache CloudFront','3 tầng':'three tier ALB EC2 RDS','sẵn sàng cao':'high availability MultiAZ ALB','website tĩnh':'static website S3 CloudFront','máy chủ':'EC2 instance'};
  const expanded=query+' '+Object.entries(aliases).filter(([phrase])=>query.toLowerCase().includes(phrase)).map(([,english])=>english).join(' ');
  const terms=words(expanded).slice(0,30);
  if(!terms.length)return {status:'empty',results:[],knowledgeIndexVersion:index.id,conflicts:[]};
  let vector:number[];
  if(index.provider==='fixture')vector=fixtureEmbedding(expanded);
  else {
    const model=await ollamaModel(origin,index.manifest.model,signal);
    if(model.digest!==index.manifest.digest)throw new Error('Published embedding model digest changed');
    [vector]=await ollamaEmbeddings(origin,model.model,[query],signal);
  }
  const embedding=vectorLiteral(vector,index.dimension);
  // Exact vector ranking on the small immutable corpus. FTS uses the same release and metadata filters.
  const filter="index_id=$1 AND (cardinality($2::text[])=0 OR metadata->'serviceTags' ?| $2) AND (cardinality($3::text[])=0 OR metadata->'pillarTags' ?| $3)";
  const lexical=await pool.query<KnowledgeChunk & {rank:number}>(`SELECT id,metadata,content,ts_rank_cd(search,to_tsquery('simple',$4)) AS rank FROM knowledge_chunks WHERE ${filter} AND search @@ to_tsquery('simple',$4) ORDER BY rank DESC,id LIMIT 15`,[index.id,serviceTags,pillarTags,terms.join(' | ')]);
  const semantic=await pool.query<KnowledgeChunk>(`WITH scoped AS MATERIALIZED (SELECT id,metadata,content,embedding FROM knowledge_chunks WHERE ${filter} AND vector_dims(embedding)=$4) SELECT id,metadata,content FROM scoped WHERE embedding <=> $5::vector < $6 ORDER BY embedding <=> $5::vector,id LIMIT 15`,[index.id,serviceTags,pillarTags,index.dimension,embedding,index.provider==='fixture'?0.64:0.58]);
  // A high-confidence lexical match must not disappear merely because the embedding model is weak in Vietnamese.
  const top=lexical.rows[0];
  const strong=top && top.rank>=0.3 && top.rank>2*(lexical.rows[1]?.rank??0);
  const fused=fuseRankings(lexical.rows,semantic.rows,Math.min(limit+1,9));
  const matches=(strong?[{...top,score:fused.find(item=>item.id===top.id)?.score??1/61},...fused.filter(item=>item.metadata.sourceId!==top.metadata.sourceId)]:fused).slice(0,Math.min(limit,8));
  const conflicts=conflictingClaims(fused);
  const results:Citation[]=matches.map(item=>({citationId:item.id,chunkId:item.id,title:item.metadata.title,url:item.metadata.url,sourceId:item.metadata.sourceId,sourceVersion:item.metadata.sourceVersion,excerpt:item.content,score:item.score}));
  return {status:conflicts.length?'conflicting':results.length?'resolved':'empty',knowledgeIndexVersion:index.id,results,conflicts};
}
