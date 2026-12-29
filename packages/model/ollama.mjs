export function localOllamaOrigin(value='http://127.0.0.1:11434') {
  const url=new URL(value);
  if(url.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/'||url.search||url.hash||url.username||url.password)throw new Error('Ollama must be a literal loopback origin');
  return url.origin;
}
export function localModelName(value) {
  if(typeof value!=='string'||!value||value.length>120||/cloud/i.test(value)||!/^[-\w.:/]+$/.test(value))throw new Error('Choose an installed local model');
  return value;
}
export async function ollamaRequest(origin,path,body,signal) {
  const response=await fetch(localOllamaOrigin(origin)+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal,redirect:'error'});
  if(!response.ok)throw new Error('Local Ollama request failed: '+response.status);
  return response;
}
export async function ollamaModel(origin,model,signal) {
  localModelName(model);
  const tags=await (await ollamaRequest(origin,'/api/tags',undefined,signal)).json();
  const installed=tags.models?.find(item=>item.name===model||item.model===model);
  if(!installed?.digest||installed.remote_host||installed.remote_model)throw new Error('Requested Ollama model is not installed locally');
  return {model,digest:installed.digest};
}
export async function ollamaEmbeddings(origin,model,texts,signal) {
  localModelName(model);
  const result=await (await ollamaRequest(origin,'/api/embed',{model,input:texts,truncate:false},signal)).json();
  if(!Array.isArray(result.embeddings)||result.embeddings.length!==texts.length)throw new Error('Ollama returned invalid embeddings');
  return result.embeddings;
}
