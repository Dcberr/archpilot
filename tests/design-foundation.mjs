import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const css = await readFile(new URL('../apps/web/app/design-system/tokens.css',import.meta.url),'utf8');
const modes = [...css.matchAll(/:root(?:, :root)?\[data-theme='(dark|light)'\]\s*\{([^}]+)\}/g)];
assert.equal(modes.length,2,'Both semantic theme blocks must exist');
const tokens = Object.fromEntries(modes.map(([,mode,block])=>[mode,Object.fromEntries([...block.matchAll(/--(color-[\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(([,key,value])=>[key,value]))]));
assert.deepEqual(Object.keys(tokens.dark).sort(),Object.keys(tokens.light).sort(),'Same semantic contract across themes');
function luminance(hex) {
  const [r,g,b] = hex.slice(1).match(/.{2}/g).map(byte=>parseInt(byte,16)/255).map(channel=>channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4);
  return 0.2126*r+0.7152*g+0.0722*b;
}
function contrast(a,b) {
  const [high,low] = [luminance(a),luminance(b)].sort((x,y)=>y-x);
  return (high+0.05)/(low+0.05);
}
const pairs = [
  ['text','background',4.5],['text','surface',4.5],['text','node',4.5],['text-muted','surface',4.5],['text-muted','node',4.5],['text-muted','group',4.5],
  ['text-secondary','surface-raised',4.5],['text-secondary','surface',4.5],['primary','surface',4.5],['primary','primary-soft',4.5],['text','primary-soft',4.5],['text-muted','surface-raised',4.5],['primary-text','primary-fill',4.5],['primary-text','primary-hover',4.5],
  ['success','success-soft',4.5],['warning','warning-soft',4.5],['danger','danger-soft',4.5],['info','info-soft',4.5],['unknown','unknown-soft',4.5],
  ['edge-label','edge-label-bg',4.5],['control-border','control',3],['focus','surface',3],['node-border','node',3],['edge','canvas',3],
];
for (const [mode,values] of Object.entries(tokens)) for (const [fg,bg,min] of pairs) {
  const ratio = contrast(values['color-'+fg],values['color-'+bg]);
  assert.ok(ratio>=min,`${mode} ${fg}/${bg} contrast ${ratio.toFixed(2)} < ${min}`);
}
const assetsDir = new URL('../apps/web/public/aws-icons/',import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json',assetsDir),'utf8'));
assert.match(manifest.archiveSha256,/^[a-f0-9]{64}$/);
const families = ['vpc','ec2','ebs','elb','s3','cloudfront','api','lambda','rds','dynamodb','sqs','sns'];
for (const id of families) assert.ok(manifest.assets[id],`Missing AWS family ${id}`);
for (const asset of Object.values(manifest.assets)) {
  const data = await readFile(new URL(asset.file,assetsDir));
  assert.equal(createHash('sha256').update(data).digest('hex'),asset.sha256,asset.file);
  assert.match(data.toString(),/<svg\b/);
}
console.log(`Design foundation: ${pairs.length*2} theme contrast pairs; ${Object.keys(manifest.assets).length} AWS SVG provenance checks; ${families.length} service families.`);
