import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BedrockRuntimeClient, ConverseCommand, ConverseStreamCommand } from '@aws-sdk/client-bedrock-runtime';
import { S3Client, CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { flociEndpoint, flociSdk, localEndpoint } from './local-endpoint.mjs';

const s3 = new S3Client({ ...flociSdk, forcePathStyle: true });
const bedrock = new BedrockRuntimeClient(flociSdk);
const Bucket = 'archpilot-smoke-' + randomUUID();
const Key = 'round-trip.txt';
await s3.send(new CreateBucketCommand({ Bucket }));
try {
  await s3.send(new PutObjectCommand({ Bucket, Key, Body: 'archpilot-local' }));
  const response = await s3.send(new GetObjectCommand({ Bucket, Key }));
  assert.equal(await response.Body.transformToString(), 'archpilot-local');
} finally {
  await s3.send(new DeleteObjectCommand({ Bucket, Key }));
  await s3.send(new DeleteBucketCommand({ Bucket }));
}
console.log('Floci S3 round-trip passed.');

const proxy = process.env.FLOCI_BEDROCK_MODE === 'proxy';
const request = {
  modelId: 'archpilot-local',
  messages: [{ role: 'user', content: [{ text: proxy
    ? 'Use lookup_service with service set to S3. /no_think' : 'Return local test text.' }] }],
  inferenceConfig: { maxTokens: proxy ? 384 : 96, temperature: 0 },
  ...(proxy ? { toolConfig: { toolChoice: { tool: { name: 'lookup_service' } }, tools: [{ toolSpec: { name: 'lookup_service', description: 'Look up an AWS service',
    inputSchema: { json: { type: 'object', properties: { service: { type: 'string' } }, required: ['service'] } } } }] } } : {}),
};
const once = await bedrock.send(new ConverseCommand(request), { abortSignal: AbortSignal.timeout(90000) });
assert.ok(once.output?.message?.content?.length);
const streamed = await bedrock.send(new ConverseStreamCommand(request), { abortSignal: AbortSignal.timeout(90000) });
const events = [];
for await (const event of streamed.stream) events.push(event);
assert.ok(events.some(event => event.messageStop));
if (proxy) {
  assert.ok(once.output.message.content.some(block => block.toolUse?.name === 'lookup_service' && block.toolUse.toolUseId),
    'Expected a tool call from Converse; stop reason: ' + once.stopReason);
  assert.ok(events.some(event => event.contentBlockStart?.start?.toolUse?.name === 'lookup_service'),
    'Expected a tool call from ConverseStream; stop reason: ' + events.find(event => event.messageStop)?.messageStop.stopReason);
}
console.log('Floci Bedrock SDK checks passed.', { mode: proxy ? 'proxy-tools' : 'stub', events: events.length });

if (process.env.COGNITO_ISSUER) {
  const issuer = new URL(process.env.COGNITO_ISSUER);
  assert.equal(issuer.origin, flociEndpoint);
  const response = await fetch(issuer.href + '/.well-known/jwks.json', { redirect: 'error' });
  assert.ok(response.ok);
  assert.ok((await response.json()).keys.length);
  console.log('Floci JWKS verified.');
}
if (process.env.OLLAMA_CHAT_MODEL && process.env.OLLAMA_EMBED_MODEL) {
  const ollama = localEndpoint(process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434');
  const tags = await (await fetch(ollama + '/api/tags', { redirect: 'error' })).json();
  const models = [process.env.OLLAMA_CHAT_MODEL, process.env.OLLAMA_EMBED_MODEL].map(name => {
    const model = tags.models.find(model => model.name === name);
    assert.ok(model && !/cloud/i.test(name) && !model.remote_host, 'Model must be installed locally: ' + name);
    return { name, digest: model.digest };
  });
  async function infer(path, payload) {
    const response = await fetch(ollama + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, keep_alive: 0 }),
    });
    assert.ok(response.ok, 'Ollama ' + path + ' ' + response.status);
    return response.json();
  }
  const chat = await infer('/api/chat', { model: models[0].name, messages: [{ role: 'user', content: 'Reply in one word: OK' }],
    stream: false, options: { num_predict: 16 } });
  assert.ok(chat.message.content);
  const embed = await infer('/api/embed', { model: models[1].name, input: 'Kiến trúc AWS' });
  assert.ok(embed.embeddings[0].length && embed.embeddings[0].every(Number.isFinite));
  console.log('Actual local Ollama chat and embed passed.', { models, dimensions: embed.embeddings[0].length });
}
