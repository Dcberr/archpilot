// Local operational inventory. Output contains aggregate metrics and public release IDs only.
import assert from 'node:assert/strict';
import { statfs } from 'node:fs/promises';
import { totalmem, freemem, cpus } from 'node:os';
import { pool } from './database.mjs';
import { localEndpoint } from './local-endpoint.mjs';

const api=localEndpoint(process.env.OPS_API_ORIGIN??'http://127.0.0.1:18081');
const ollama=localEndpoint(process.env.OLLAMA_BASE_URL??'http://127.0.0.1:11434');
async function json(origin,path) {
  const response=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.ok(response.ok, path+' returned '+response.status);
  return response.json();
}
try {
  const health={live:await json(api,'/health/live'),ready:await json(api,'/health/ready')};
  assert.equal(health.ready.status,'ok');
  const disk=await statfs(process.cwd());
  const tags=await json(ollama,'/api/tags');
  const models=[process.env.OLLAMA_CHAT_MODEL??'qwen3:0.6b',process.env.OLLAMA_EMBED_MODEL??'nomic-embed-text:latest'].map(name=>{
    const model=tags.models.find(item=>item.name===name);
    assert.ok(model&&!model.remote_host&&!/cloud/i.test(name),'Local model unavailable: '+name);
    return {name,digest:model.digest,sizeBytes:model.size};
  });
  const releases=(await pool.query(`SELECT p.kind,p.release_id AS id,r.published_at,
    CASE WHEN p.kind='pricing' THEN (SELECT min(row->>'publicationDate') FROM jsonb_array_elements(r.payload) row) END AS oldest_publication
    FROM data_release_pointers p JOIN data_releases r ON r.kind=p.kind AND r.id=p.release_id ORDER BY p.kind`)).rows;
  const indexes=(await pool.query('SELECT p.provider,p.index_id AS id,v.dimension,v.published_at FROM knowledge_index_pointers p JOIN knowledge_index_versions v ON v.id=p.index_id ORDER BY p.provider')).rows;
  const runs=(await pool.query('SELECT status,count(*)::int AS count FROM agent_runs GROUP BY status ORDER BY status')).rows;
  const queue=(await pool.query("SELECT count(*)::int AS pending,COALESCE(max(extract(epoch FROM now()-created_at)),0)::float AS oldest_seconds FROM agent_runs WHERE status IN ('queued','running')")).rows[0];
  const agentTiming=(await pool.query(`SELECT round(percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM (e.created_at-r.created_at))*1000)::numeric)::int AS p95_ms
    FROM agent_runs r JOIN agent_run_events e ON e.project_id=r.project_id AND e.run_id=r.id
    WHERE e.type='run.completed' AND r.context->'provider'->>'mode'='ollama'`)).rows[0];
  const database=(await pool.query(`SELECT current_setting('server_version') AS version,pg_database_size(current_database())::float AS bytes,
    (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database()) AS connections,
    (SELECT extversion FROM pg_extension WHERE extname='vector') AS vector,
    (SELECT count(*)::int FROM cost_estimates) AS estimates,
    (SELECT count(*)::int FROM architecture_reviews) AS reviews`)).rows[0];
  console.log(JSON.stringify({health,ollamaVersion:(await json(ollama,'/api/version')).version,models,
    loadedModels:(await json(ollama,'/api/ps')).models.map(model=>({name:model.name,sizeBytes:model.size,vramBytes:model.size_vram})),
    hardware:{cpu:cpus()[0]?.model,logicalCpus:cpus().length,totalMemoryBytes:totalmem(),freeMemoryBytes:freemem(),diskAvailableBytes:disk.bavail*disk.bsize},
    releases,indexes,runs,queue,agentTiming,database},null,2));
} finally {await pool.end();}
