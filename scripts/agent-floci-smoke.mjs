import assert from 'node:assert/strict';
import { modelTurn, pinProvider, providerConfig } from '../apps/api/src/agent/provider.ts';
const config=await pinProvider(providerConfig({...process.env,AGENT_PROVIDER:'floci'}),AbortSignal.timeout(15_000));
const proxy=config.flociMode==='proxy';
const response=await modelTurn(config,[{role:'user',content:proxy?'Use search_aws_docs with query set to RDS encryption. /no_think':'Return local test text.'}],AbortSignal.timeout(30_000),['search_aws_docs']);
assert.ok(response.text||response.calls.length);
if(proxy)assert.ok(response.calls.some(call=>call.name==='search_aws_docs'&&call.id&&typeof call.args==='object'));
console.log('Agent Floci stream adapter passed', {mode:config.flociMode,toolCalls:response.calls.length});
