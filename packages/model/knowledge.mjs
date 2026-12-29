import { readFileSync } from 'node:fs';
import { digest } from './index.mjs';
export const knowledgeSeed = JSON.parse(readFileSync(new URL('./data/knowledge-seed.json',import.meta.url),'utf8'));
export const knowledgeVersion = 'archpilot-curated-v1';
export function words(text) {
  return [...new Set(text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/đ/g,'d').match(/[\p{L}\p{N}]+/gu)??[])].filter(word=>word.length>1);
}
export function fixtureEmbedding(text) {
  const values=Array(96).fill(0);
  for(const word of words(text)) {const hash=digest(word);values[parseInt(hash.slice(0,8),16)%values.length]++;}
  if(!values.some(Boolean))values[0]=1;
  return values;
}
export function knowledgeChunks(seed=knowledgeSeed) {
  const sources=new Set();
  return seed.map(item=>{
    const url=new URL(item.url);
    if(url.protocol!=='https:'||url.hostname!=='docs.aws.amazon.com'||url.username||url.password||sources.has(item.sourceId)||!item.content||item.content.length>3500) throw new Error('Invalid curated knowledge source');
    const claims=item.claims??[];
    if(!Array.isArray(claims)||claims.some(claim=>!claim||typeof claim.factKey!=='string'||typeof claim.scope!=='string'||!['string','boolean','number'].includes(typeof claim.value)))throw new Error('Invalid structured knowledge claim');
    sources.add(item.sourceId);
    const metadata={sourceId:item.sourceId,title:item.title,url:item.url,serviceTags:item.serviceTags,pillarTags:item.pillarTags,aliases:item.aliases+' '+words(item.aliases+' '+item.content).join(' '),sourceVersion:knowledgeVersion,sourceType:'curated_summary',regionScopes:['global'],contentHash:digest(item.content),claims};
    return {id:digest([metadata,item.content]),metadata,content:item.content};
  });
}
export function vectorLiteral(vector,dimension) {
  if(!Array.isArray(vector)||vector.length!==dimension||dimension<1||dimension>4096||!vector.every(Number.isFinite)||!vector.some(value=>value!==0))throw new Error('Invalid embedding vector');
  return '['+vector.join(',')+']';
}
export function fuseRankings(lexical,semantic,limit=6) {
  const scores=new Map();
  for(const list of [lexical,semantic]) list.forEach((item,index)=>{
    const existing=scores.get(item.id)??{...item,score:0};existing.score+=1/(60+index+1);scores.set(item.id,existing);
  });
  const seen=new Set();
  return [...scores.values()].sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).filter(item=>{const key=item.metadata.sourceId;if(seen.has(key))return false;seen.add(key);return true;}).slice(0,limit);
}
export function validCitations(ids, evidence) {
  if(!Array.isArray(ids)||!ids.every(id=>typeof id==='string'&&evidence.some(item=>item.citationId===id)))throw new Error('Unverified citation');
  return evidence.filter(item=>ids.includes(item.citationId));
}

// Only compare explicit, normalized assertions with the same applicability scope. Free-text similarity is not contradiction evidence.
export function conflictingClaims(chunks) {
  const claims=new Map();
  for(const chunk of chunks)for(const claim of chunk.metadata.claims??[]) {
    const key=JSON.stringify([claim.factKey,claim.scope]);
    const entries=claims.get(key)??[];entries.push({value:claim.value,sourceId:chunk.metadata.sourceId});claims.set(key,entries);
  }
  return [...claims.entries()].filter(([,items])=>new Set(items.map(item=>JSON.stringify(item.value))).size>1).map(([key,items])=>{const [factKey,scope]=JSON.parse(key);return {factKey,scope,sourceIds:[...new Set(items.map(item=>item.sourceId))].sort()};});
}
