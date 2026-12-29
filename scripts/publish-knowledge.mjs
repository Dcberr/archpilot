import { pool } from './database.mjs';
import { knowledgeChunks, digest, fixtureEmbedding, vectorLiteral, ollamaEmbeddings, ollamaModel, localOllamaOrigin, knowledgeVersion } from '../packages/model/index.mjs';

try {
  const provider=process.argv.includes('--ollama')?'ollama':'fixture';
  const chunks=knowledgeChunks();
  const texts=chunks.map(chunk=>[chunk.metadata.title,chunk.metadata.aliases,chunk.content].join('\n'));
  const origin=localOllamaOrigin(process.env.OLLAMA_BASE_URL);
  const signal=AbortSignal.timeout(120_000);
  const identity=provider==='ollama'?await ollamaModel(origin,process.env.OLLAMA_EMBED_MODEL??'nomic-embed-text:latest',signal):{model:'fixture-hash-v1',digest:'fixture-hash-v1'};
  const vectors=provider==='ollama'?await ollamaEmbeddings(origin,identity.model,texts,signal):texts.map(fixtureEmbedding);
  const dimension=vectors[0]?.length;
  const literals=vectors.map(vector=>vectorLiteral(vector,dimension));
  const manifest={version:knowledgeVersion,provider,...identity,dimension,chunkIds:chunks.map(chunk=>chunk.id)};
  const id=digest(manifest);
  const db=await pool.connect();
  try {
    await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(370107)');
    await db.query('INSERT INTO knowledge_index_versions(id,manifest,provider,dimension) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',[id,manifest,provider,dimension]);
    for(const [index,chunk] of chunks.entries())await db.query('INSERT INTO knowledge_chunks(index_id,id,metadata,content,embedding) VALUES ($1,$2,$3,$4,$5::vector) ON CONFLICT DO NOTHING',[id,chunk.id,chunk.metadata,chunk.content,literals[index]]);
    const count=(await db.query('SELECT count(*)::int AS count FROM knowledge_chunks WHERE index_id=$1 AND vector_dims(embedding)=$2',[id,dimension])).rows[0].count;
    if(count!==chunks.length)throw new Error('Index validation failed');
    await db.query('INSERT INTO knowledge_index_pointers(provider,index_id) VALUES ($1,$2) ON CONFLICT(provider) DO UPDATE SET index_id=EXCLUDED.index_id',[provider,id]);
    await db.query('COMMIT');console.log('Published knowledge index', {id,provider,...identity,dimension,chunks:count});
  } catch(error) {await db.query('ROLLBACK');throw error;} finally {db.release();}
} finally {await pool.end();}
