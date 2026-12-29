import { randomUUID } from 'node:crypto';
import { BedrockRuntimeClient, ConverseStreamCommand, type Message, type Tool } from '@aws-sdk/client-bedrock-runtime';
import { agentTools, localModelName, localOllamaOrigin, ollamaModel, ollamaRequest } from '@archpilot/model';

export type ProviderMode='mock'|'ollama'|'floci';
export type ModelConfig={mode:ProviderMode;origin:string;model:string;digest:string;flociMode?:string};
export type Call={id:string;name:string;args:unknown};
export type Turn={text:string;calls:Call[]};
export type MessageTurn={role:'system'|'user'|'assistant'|'tool';content:string;calls?:Call[];callId?:string;toolName?:string};
export function providerConfig(env=process.env):Omit<ModelConfig,'digest'> {
  const mode=env.AGENT_PROVIDER??(env.OLLAMA_CHAT_MODEL?'ollama':'mock');
  if(!['mock','ollama','floci'].includes(mode))throw new Error('Unsupported Agent provider');
  if(mode==='mock')return {mode:'mock',origin:'http://127.0.0.1:11434',model:'mock-v1'};
  const model=localModelName(env.OLLAMA_CHAT_MODEL??'qwen3:0.6b');
  if(mode==='floci'&&!['stub','proxy'].includes(env.FLOCI_BEDROCK_MODE??'stub'))throw new Error('Unsupported Floci mode');
  return {mode:mode as ProviderMode,origin:localOllamaOrigin(mode==='floci'?env.FLOCI_ENDPOINT??'http://127.0.0.1:4566':env.OLLAMA_BASE_URL),model,flociMode:mode==='floci'?env.FLOCI_BEDROCK_MODE??'stub':undefined};
}
export async function pinProvider(config:Omit<ModelConfig,'digest'>,signal:AbortSignal):Promise<ModelConfig> {
  if(config.mode==='mock'||config.mode==='floci'&&config.flociMode==='stub')return {...config,digest:config.mode==='mock'?'mock-v1':'floci-stub-v1'};
  const origin=config.mode==='ollama'?config.origin:localOllamaOrigin(process.env.OLLAMA_BASE_URL);
  return {...config,digest:(await ollamaModel(origin,config.model,signal)).digest};
}
function mock(messages:MessageTurn[]):Turn {
  const prompt=messages.findLast(message=>message.role==='user')?.content??'';
  const completed=messages.filter(message=>message.role==='tool');
  const call=(name:string,args:unknown)=>({text:'',calls:[{id:randomUUID(),name,args}]});
  if(!completed.some(message=>message.toolName==='search_aws_docs'))return call('search_aws_docs',{query:prompt.slice(0,1800),limit:4});
  if(!completed.some(message=>message.toolName==='get_architecture'))return call('get_architecture',{detailLevel:'detail'});
  if(/cost|budget|chi phí|ngân sách|tối ưu|optimiz/i.test(prompt)&&!completed.some(message=>message.toolName==='estimate_cost'))return call('estimate_cost',{});
  if(/review|risk|rủi ro|bảo mật|reliab|đánh giá/i.test(prompt)&&!completed.some(message=>message.toolName==='analyze_risks'))return call('analyze_risks',{});
  if(/multiaz|multi-az/i.test(prompt)&&/enable|bật|chuyển/i.test(prompt)&&!completed.some(message=>message.toolName==='propose_changes')) {
    const result=completed.find(message=>message.toolName==='get_architecture');
    const parsed=JSON.parse(result?.content??'{}');
    const db=parsed.data?.nodes?.find((node:{resourceType?:string})=>node.resourceType==='AWS::RDS::DBInstance');
    if(db)return call('propose_changes',{operations:[{op:'updateResourceConfig',resourceId:db.id,changes:{MultiAZ:true}}],rationale:'Enable Multi-AZ for review.',assumptions:[]});
  }
  const cited=completed.filter(message=>message.toolName==='search_aws_docs').flatMap(message=>JSON.parse(message.content).data?.results??[]).map((item:{citationId:string})=>item.citationId);
  return {calls:[],text:JSON.stringify({answer:'Đã thu thập thông tin thiết kế và bằng chứng từ các công cụ. Xem kết quả và nguồn tham khảo bên dưới.',citationIds:cited,assumptions:[],questions:[]})};
}
async function ollama(config:ModelConfig,messages:MessageTurn[],signal:AbortSignal,names?:string[]):Promise<Turn> {
  const tools=agentTools.filter(tool=>!names||names.includes(tool.name)).map(tool=>({type:'function',function:{name:tool.name,description:tool.description,parameters:tool.parameters}}));
  const history=messages.map(message=>({role:message.role,content:message.content,...(message.calls?.length?{tool_calls:message.calls.map(call=>({id:call.id,function:{name:call.name,arguments:call.args}}))}:{}),...(message.toolName?{tool_name:message.toolName,tool_call_id:message.callId}:{})}));
  const response=await ollamaRequest(config.origin,'/api/chat',{model:config.model,messages:history,tools,stream:true,think:false,...(names?.length===0?{format:{type:'object',properties:{answer:{type:'string'},citationIds:{type:'array',items:{type:'string'}},assumptions:{type:'array',items:{type:'string'}},questions:{type:'array',items:{type:'string'}}},required:['answer','citationIds','assumptions','questions'],additionalProperties:false}}:{}),options:{temperature:0,num_ctx:8192,num_predict:768}},signal);
  if(!response.body)throw new Error('Ollama stream unavailable');
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',text='',done=false;
  const calls:Call[]=[];
  function consume(line:string) {
    if(!line.trim())return;
    const event=JSON.parse(line);
    if(event.error)throw new Error('Local model stream failed');
    text+=event.message?.content??'';
    if(text.length>16000)throw new Error('Model output limit');
    for(const item of event.message?.tool_calls??[]) {
      if(typeof item.function?.name!=='string'||typeof item.function.arguments!=='object'||!item.function.arguments)throw new Error('Incomplete tool call');
      calls.push({id:typeof item.id==='string'?item.id:randomUUID(),name:item.function.name,args:item.function.arguments});
    }
    if(event.done){if(event.done_reason==='length')throw new Error('Model output truncated');done=true;}
  }
  try {for(;;){const chunk=await reader.read();if(chunk.done)break;buffer+=decoder.decode(chunk.value,{stream:true});if(buffer.length>100_000)throw new Error('Model stream limit');const lines=buffer.split('\n');buffer=lines.pop()??'';lines.forEach(consume);}buffer+=decoder.decode();consume(buffer);}finally{await reader.cancel().catch(()=>{});}
  if(!done)throw new Error('Incomplete local model stream');
  return {text,calls};
}
async function floci(config:ModelConfig,history:MessageTurn[],signal:AbortSignal,names?:string[]):Promise<Turn> {
  const client=new BedrockRuntimeClient({endpoint:localOllamaOrigin(config.origin),region:'us-east-1',credentials:{accessKeyId:'test',secretAccessKey:'test'},maxAttempts:1});
  const system=history.filter(message=>message.role==='system').map(message=>({text:message.content}));
  const messages:Message[]=[];
  for(const message of history.filter(item=>item.role!=='system')) {
    if(message.role==='tool') {
      const content={toolResult:{toolUseId:message.callId!,content:[{text:message.content}]}};
      if(messages.at(-1)?.role==='user')messages.at(-1)?.content?.push(content);else messages.push({role:'user',content:[content]});
    } else {
      const content:NonNullable<Message['content']>=[];
      if(message.content)content.push({text:message.content});
      for(const call of message.calls??[])content.push({toolUse:{toolUseId:call.id,name:call.name,input:call.args as never}});
      messages.push({role:message.role as 'user'|'assistant',content});
    }
  }
  const tools:Tool[]=agentTools.filter(tool=>!names||names.includes(tool.name)).map(tool=>({toolSpec:{name:tool.name,description:tool.description,inputSchema:{json:tool.parameters as never}}}));
  try {
    const response=await client.send(new ConverseStreamCommand({modelId:config.model,system,messages,toolConfig:{tools,...(names?.length===1&&config.flociMode==='proxy'?{toolChoice:{tool:{name:names[0]}}}:{})},inferenceConfig:{maxTokens:768,temperature:0}}),{abortSignal:signal});
    let text='',stopped=false;const blocks=new Map<number,{id:string;name:string;args:string}>();
    for await(const event of response.stream??[]) {
      const start=event.contentBlockStart?.start?.toolUse;
      if(start)blocks.set(event.contentBlockStart!.contentBlockIndex!,{id:start.toolUseId??'',name:start.name??'',args:''});
      const delta=event.contentBlockDelta?.delta;
      if(delta?.text)text+=delta.text;
      if(delta?.toolUse?.input!==undefined){const block=blocks.get(event.contentBlockDelta!.contentBlockIndex!);if(!block)throw new Error('Uncorrelated tool delta');block.args+=delta.toolUse.input;}
      if(event.messageStop){if(event.messageStop.stopReason==='max_tokens')throw new Error('Truncated Bedrock stream');stopped=true;}
      if(text.length>16000||signal.aborted)throw new Error('Stream limit');
    }
    if(!stopped)throw new Error('Incomplete Bedrock stream');
    return {text,calls:[...blocks.values()].map(block=>({id:block.id,name:block.name,args:JSON.parse(block.args)}))};
  } finally {client.destroy();}
}
export async function modelTurn(config:ModelConfig,messages:MessageTurn[],signal:AbortSignal,names?:string[]):Promise<Turn> {
  signal.throwIfAborted();
  return config.mode==='mock'?mock(messages):config.mode==='ollama'?ollama(config,messages,signal,names):floci(config,messages,signal,names);
}
