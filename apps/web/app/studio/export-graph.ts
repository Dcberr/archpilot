import { canvasMetrics } from '../design-system/canvas-metrics';
import { resourceIconPath } from '../design-system/resource-icon';
import { groupType, parentOf } from './graph';
import type { Graph, Entity } from './types';

type Box = {x:number;y:number;width:number;height:number};
function geometry(graph: Graph) {
  const order=['vpc','az','subnet'];
  const items=[...graph.groups.slice().sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind)),...graph.nodes];
  const boxes=new Map<string,Box>();
  for (const [index,item] of items.entries()) {
    const parent=boxes.get(parentOf(item)??'');
    const local=graph.layout[item.id]??(parent?{x:24+(index%3)*20,y:58+(index%5)*72}:{x:40+(index%4)*210,y:48+Math.floor(index/4)*125});
    boxes.set(item.id,{x:local.x+(parent?.x??0),y:local.y+(parent?.y??0),width:groupType(item)?local.width??canvasMetrics.groupWidth:canvasMetrics.nodeWidth,height:groupType(item)?local.height??canvasMetrics.groupHeight:canvasMetrics.nodeHeight});
  }
  return {items,boxes};
}
function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('Không thể tải biểu tượng AWS.'));image.src=url;});
}
export async function renderGraph(graph:Graph,theme:string):Promise<HTMLCanvasElement> {
  const {items,boxes}=geometry(graph);
  const bounds=[...boxes.values()];
  const minX=Math.min(...(bounds.length?bounds.map(box=>box.x):[0]))-28, minY=Math.min(...(bounds.length?bounds.map(box=>box.y):[0]))-28;
  const width=Math.max(320,Math.max(...(bounds.length?bounds.map(box=>box.x+box.width):[0]))-minX+28);
  const height=Math.max(180,Math.max(...(bounds.length?bounds.map(box=>box.y+box.height):[0]))-minY+28);
  const scale=Math.min(2,4096/width,4096/height);
  const canvas=document.createElement('canvas');canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);
  const context=canvas.getContext('2d');if(!context)throw new Error('Không thể tạo ảnh kiến trúc.');
  const ctx:CanvasRenderingContext2D=context;
  const css=getComputedStyle(document.documentElement);
  const color=(token:string)=>css.getPropertyValue('--color-'+token).trim();
  ctx.scale(scale,scale);ctx.translate(-minX,-minY);
  ctx.fillStyle=color('canvas');ctx.fillRect(minX,minY,width,height);
  ctx.textBaseline='middle'; ctx.lineWidth=1.5;
  const icons=new Map<string,HTMLImageElement>();
  const paths=new Set(items.flatMap(item=>{const path=resourceIconPath(item.resourceType,item.config?.SubnetType,theme);return path?[path]:[];}));
  await Promise.all([...paths].map(async path=>icons.set(path,await loadImage(path))));
  function drawBox(item:Entity) {
    const box=boxes.get(item.id)!;const group=groupType(item);
    ctx.fillStyle=color(group?'group':'node');ctx.strokeStyle=color('node-border');
    ctx.beginPath();ctx.roundRect(box.x,box.y,box.width,box.height,6);ctx.fill();ctx.stroke();
    const path=resourceIconPath(item.resourceType,item.config?.SubnetType,theme);const icon=path&&icons.get(path);
    if(icon)ctx.drawImage(icon,box.x+10,box.y+12,28,28);
    else {ctx.strokeStyle=color('text-muted');ctx.strokeRect(box.x+12,box.y+15,22,22);}
    ctx.fillStyle=color('text');ctx.font='600 13px '+css.getPropertyValue('--font-ui');
    ctx.fillText(item.label,box.x+46,box.y+(group?26:33),Math.max(10,box.width-54));
  }
  items.filter(groupType).forEach(drawBox);
  function arrow(x:number,y:number,angle:number) {
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-9*Math.cos(angle-.45),y-9*Math.sin(angle-.45));ctx.lineTo(x-9*Math.cos(angle+.45),y-9*Math.sin(angle+.45));ctx.closePath();ctx.fill();
  }
  for (const link of graph.edges) {
    const a=boxes.get(link.sourceId), b=boxes.get(link.targetId); if(!a||!b)continue;
    const leftToRight=a.x+a.width/2<=b.x+b.width/2;
    const sx=leftToRight?a.x+a.width:a.x,sy=a.y+a.height/2,tx=leftToRight?b.x:b.x+b.width,ty=b.y+b.height/2;
    ctx.strokeStyle=color('edge');ctx.fillStyle=color('edge');ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(tx,ty);ctx.stroke();
    const angle=Math.atan2(ty-sy,tx-sx);arrow(tx,ty,angle);if(link.direction==='bidirectional')arrow(sx,sy,angle+Math.PI);
    const label=link.label||link.type;ctx.font='12px '+css.getPropertyValue('--font-ui');
    const textWidth=Math.min(ctx.measureText(label).width,width-12);
    const centerX=Math.max(minX+textWidth/2+6,Math.min(minX+width-textWidth/2-6,(sx+tx)/2)),centerY=(sy+ty)/2;
    ctx.fillStyle=color('canvas');ctx.fillRect(centerX-textWidth/2-3,centerY-8,textWidth+6,16);ctx.fillStyle=color('text');ctx.fillText(label,centerX-textWidth/2,centerY,textWidth);
  }
  items.filter(item=>!groupType(item)).forEach(drawBox);
  return canvas;
}
export function downloadBlob(blob:Blob,name:string) {
  const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
export async function downloadGraph(graph:Graph,format:'png'|'json',theme:string) {
  if(format==='json') {downloadBlob(new Blob([JSON.stringify(graph,null,2)],{type:'application/json'}),'archpilot-architecture.json');return;}
  const canvas=await renderGraph(graph,theme);
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Không thể mã hóa ảnh PNG.')),'image/png'));
  downloadBlob(blob,'archpilot-architecture.png');
}
