import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome', headless: true });
let cleanup;
let page;
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const root = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3000';
  assert.match(root, /^http:\/\/127\.0\.0\.1:\d+$/);
  const issues = [];
  page.on('pageerror', error => issues.push(error.message));
  await page.goto(root + '/projects');
  await page.getByRole('button', { name: 'Đăng nhập qua Cognito local' }).click();
  await page.locator('input[name=username]').fill('alice');
  await page.locator('input[name=password]').fill('ArchPilot-Local-02!');
  const exchange = page.waitForResponse(response => response.url().endsWith('/oauth2/token') && response.request().method() === 'POST');
  await page.locator('button[type=submit], input[type=submit]').first().click();
  await page.getByRole('heading', { name: 'Project của bạn' }).waitFor();
  const auth = 'Bearer ' + (await (await exchange).json()).access_token;
  const api = async (path, method = 'GET', data) => {
    const response = await page.request.fetch(root + '/api/v1' + path, { method, data, headers: { Authorization: auth } });
    assert.ok(response.ok(), (response.status() + ' ' + await response.text()).slice(0, 650));
    return response.status() === 204 ? undefined : response.json();
  };
  const name = 'Studio smoke ' + randomUUID().slice(0, 8);
  await page.getByLabel('Tên project').fill(name);
  const created = page.waitForResponse(response => response.url().endsWith('/api/v1/projects') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Tạo project' }).click();
  const project = await (await created).json();
  const path = '/projects/' + project.id;
  cleanup = () => api(path, 'DELETE');
  await page.getByRole('button', { name: 'Mở Architecture Studio' }).click();
  await page.getByRole('textbox', { name: 'Tìm dịch vụ AWS' }).waitFor();
  const catalog = await api('/catalog/services?version=example-v1&region=ap-southeast-1');
  assert.equal(catalog.families.length, 12);
  assert.equal(catalog.resources.length, 17);
  const lambda = await api('/catalog/resources/' + encodeURIComponent('AWS::Lambda::Function') + '?version=example-v1');
  assert.equal(lambda.resource.fields.find(field => field.key === 'MemorySize').max, 10240);

  async function saved() {
    await page.getByText('Đã lưu', { exact: true }).waitFor();
    return api(path + '/draft');
  }
  const search = page.getByRole('textbox', { name: 'Tìm dịch vụ AWS' });
  await search.fill('Lambda');
  await page.getByRole('button', { name: 'Chi tiết Lambda Function', exact: true }).click();
  await page.getByRole('link', { name: /Tài liệu AWS/ }).waitFor();
  await page.getByRole('button', { name: 'Thêm vào canvas' }).click();
  await page.getByRole('button', { name: 'Đóng chi tiết' }).click();
  const memory = page.getByRole('spinbutton', { name: /MemorySize/ });
  await memory.fill('127');
  await page.getByText('Cần sửa dữ liệu', { exact: true }).waitFor();
  assert.equal((await api(path + '/draft')).revision, 0);
  await memory.fill('256');
  assert.equal((await saved()).snapshot.nodes[0].config.MemorySize, 256);

  await search.fill('Lambda');
  await page.getByRole('button', { name: 'Nhân bản' }).click();
  await page.getByText('2 resource · 0 nhóm · 0 kết nối').waitFor();
  await page.getByRole('button', { name: 'Hoàn tác', exact: true }).click();
  await page.getByText('1 resource · 0 nhóm · 0 kết nối').waitFor();
  await page.getByRole('button', { name: 'Làm lại', exact: true }).click();
  await page.getByText('2 resource · 0 nhóm · 0 kết nối').waitFor();
  await page.getByRole('button', { name: 'Xoá thành phần' }).click();
  assert.equal((await saved()).snapshot.nodes.length, 1);
  await search.fill('HTTP API');
  await page.getByRole('button', { name: 'Thêm HTTP API', exact: true }).press('Enter');
  const first = await saved();
  const http = first.snapshot.nodes.find(node => node.resourceType === 'AWS::ApiGatewayV2::Api');
  const handler = first.snapshot.nodes.find(node => node.resourceType === 'AWS::Lambda::Function');
  await page.getByText('Kết nối thành phần', { exact: true }).click();
  await page.getByLabel('Nguồn', { exact: true }).selectOption(http.id);
  await page.getByLabel('Đích', { exact: true }).selectOption(handler.id);
  await page.getByLabel('Loại', { exact: true }).selectOption('invokes');
  await page.getByRole('button', { name: 'Thêm kết nối', exact: true }).click();
  assert.equal((await saved()).snapshot.edges[0].type, 'invokes');
  const beforeLayout = await saved();
  await page.getByRole('button', { name: 'Tự bố trí' }).click();
  await page.waitForFunction(revision => document.querySelector('.studio-top span')?.textContent?.includes('R' + revision), beforeLayout.revision + 1);
  const arranged = await saved();
  assert.equal(arranged.snapshot.edges.length, 1);
  assert.equal(arranged.semanticHash, beforeLayout.semanticHash);
  const tile = page.locator('.react-flow__node').filter({ hasText: 'Lambda Function' }).first();
  await tile.hover();
  const bounds = await tile.boundingBox();
  assert.ok(bounds);
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 35, bounds.y + bounds.height / 2 + 45, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(revision => document.querySelector('.studio-top span')?.textContent?.includes('R' + revision), arranged.revision + 1);
  const moved = await saved();
  assert.notDeepEqual(moved.snapshot.layout[handler.id], arranged.snapshot.layout[handler.id]);
  assert.equal(moved.semanticHash, arranged.semanticHash);
  await search.fill('S3 Bucket');
  const source = page.getByRole('button', { name: 'Thêm S3 Bucket', exact: true });
  const pane = page.locator('.react-flow__pane');
  await source.dragTo(pane, { targetPosition: { x: 40, y: 175 } });
  await page.getByText('3 resource · 0 nhóm · 1 kết nối').waitFor();
  assert.ok((await saved()).snapshot.nodes.some(node => node.resourceType === 'AWS::S3::Bucket'));


  await search.fill('');
  await page.getByRole('button', { name: 'Thêm VPC', exact: true }).click();
  await page.getByRole('button', { name: 'Thêm Availability Zone', exact: true }).click();
  await page.getByRole('button', { name: 'Thêm Subnet', exact: true }).click();
  await page.getByRole('button', { name: 'Thêm EC2 Instance', exact: true }).click();
  const nested = await saved();
  assert.deepEqual(nested.snapshot.groups.map(group => group.kind), ['vpc', 'az', 'subnet']);
  const ec2 = nested.snapshot.nodes.find(node => node.resourceType === 'AWS::EC2::Instance');
  const subnet = nested.snapshot.groups.find(group => group.kind === 'subnet');
  assert.deepEqual(ec2.placement.subnetIds, [subnet.id]);
  await page.getByLabel('Nhóm triển khai', { exact: true }).selectOption('');
  assert.equal((await saved()).snapshot.nodes.find(node => node.id === ec2.id).placement, undefined);
  await page.getByLabel('Nhóm triển khai', { exact: true }).selectOption(subnet.id);
  const placed = await saved();
  assert.deepEqual(placed.snapshot.nodes.find(node => node.id === ec2.id).placement.subnetIds, [subnet.id]);
  await page.getByText('Phiên bản (0)', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Tên phiên bản Studio' }).fill('Studio baseline');
  await page.getByRole('button', { name: 'Lưu phiên bản Studio' }).click();
  await page.getByRole('button', { name: 'Khôi phục Studio baseline' }).waitFor();

  // A separate client advances the server revision while Studio retains its old baseline.
  const remote = structuredClone(placed.snapshot);
  remote.nodes[0].label = 'Remote revision';
  await api(path + '/draft', 'PUT', { snapshot: remote, expectedRevision: placed.revision });
  await page.getByRole('textbox', { name: 'Tên thành phần' }).fill('Local unsaved edit');
  await page.getByText('Xung đột phiên bản', { exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Tên thành phần' }).inputValue(), 'Local unsaved edit');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Mở bản server' }).click();
  const refreshed = await saved();
  assert.equal(refreshed.snapshot.nodes[0].label, 'Remote revision');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Khôi phục Studio baseline' }).click();
  await page.waitForFunction(revision => document.querySelector('.studio-top span')?.textContent?.includes('R' + revision), refreshed.revision + 1);
  const restored = await saved();
  assert.equal(restored.snapshot.nodes[0].label, placed.snapshot.nodes[0].label);
  const vpc = restored.snapshot.groups.find(group => group.kind === 'vpc');
  await page.getByTestId('rf__node-' + vpc.id).press('Enter');
  await page.waitForFunction(() => {
    const labels = [...document.querySelectorAll('.studio-inspector label')];
    return labels.find(label => label.textContent.includes('Tên thành phần'))?.querySelector('input')?.value === 'VPC';
  });
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Xoá thành phần' }).click();
  const ungrouped = await saved();
  assert.equal(ungrouped.snapshot.groups.length, 0);
  assert.equal(ungrouped.snapshot.nodes.length, restored.snapshot.nodes.length);
  assert.equal(ungrouped.snapshot.nodes.find(node => node.id === ec2.id).placement, undefined);

  const stress = JSON.parse(await readFile(new URL('./fixtures/stress-100.json', import.meta.url), 'utf8'));
  if (stress.region !== placed.snapshot.region) {
    stress.region = placed.snapshot.region;
    for (const node of stress.nodes) if (node.region) node.region = stress.region;
    for (const group of stress.groups) if (group.region) group.region = stress.region;
  }
  await api(path + '/draft', 'PUT', { snapshot: stress, expectedRevision: ungrouped.revision });
  await page.getByRole('button', { name: '← Projects' }).click();
  await page.getByRole('button', { name: 'Mở Architecture Studio' }).click();
  const start = performance.now();
  await page.getByText('100 resource · 0 nhóm · 150 kết nối').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 100 &&
    document.querySelectorAll('.react-flow__edge').length === 150);
  const render = Math.round(performance.now() - start);
  const viewport = page.locator('.react-flow__viewport');
  const beforePan = await viewport.evaluate(element => element.style.transform);
  const canvasBounds = await page.getByRole('region', { name: 'Canvas kiến trúc' }).boundingBox();
  assert.ok(canvasBounds);
  await page.mouse.move(canvasBounds.x + 90, canvasBounds.y + 140);
  const sampling = page.evaluate(() => new Promise(resolve => {
    let frames = 0;
    let start;
    function sample(time) {
      start ??= time;
      if (time - start >= 1000) resolve(Math.round(frames * 1000 / (time - start)));
      else { frames++; requestAnimationFrame(sample); }
    }
    requestAnimationFrame(sample);
  }));
  for (let frame = 0; frame < 15; frame++) {
    await page.mouse.wheel(0, frame % 2 ? -32 : 32);
    await new Promise(resolve => setTimeout(resolve, 42));
  }
  // Last pan has a net offset so the viewport should differ from baseline.
  await page.waitForFunction(prior => document.querySelector('.react-flow__viewport')?.style.transform !== prior, beforePan);
  const panFps = await sampling;
  assert.equal((await api(path + '/draft')).snapshot.edges.length, 150);
  await page.getByRole('button', { name: '← Projects' }).click();
  await cleanup();
  cleanup = undefined;
  await page.getByLabel('Tên project').fill('Template smoke ' + randomUUID().slice(0,8));
  await page.getByLabel('Kiến trúc mẫu').selectOption('T-03');
  const templateCreated = page.waitForResponse(response => response.url().endsWith('/api/v1/projects') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Tạo project' }).click();
  const copied = await (await templateCreated).json();
  const templatePath = '/projects/' + copied.id;
  cleanup = () => api(templatePath, 'DELETE');
  assert.equal(copied.templateId, 'T-03');
  await page.getByRole('button', {name:'Mở Architecture Studio'}).click();
  await page.getByText('Workload & yêu cầu',{exact:true}).click();
  await page.getByLabel('monthlyBudget · USD/month').fill('42.50');
  await page.getByText('Đã lưu',{exact:true}).waitFor();
  assert.equal((await api(templatePath + '/draft')).snapshot.constraints.monthlyBudget.value,'42.50');
  await page.getByText('Ước tính chi phí',{exact:true}).click();
  await page.getByRole('button',{name:'Tính chi phí'}).click();
  await page.getByText(/partial · USD/).waitFor();
  await page.getByText(/alb.hours · USD/).click();
  await page.getByRole('link',{name:'AWS Price List'}).waitFor();
  assert.match(await page.getByRole('link',{name:'AWS Price List'}).getAttribute('href'),/pricing\.us-east-1\.amazonaws\.com/);
  await page.getByRole('button',{name:'So sánh 1× / 2× / 5×'}).click();
  await page.getByText(/5× · USD/).waitFor();
  await page.getByLabel('monthlyBudget · USD/month').fill('45.00');
  await page.getByText('Đã lưu',{exact:true}).waitFor();
  await page.getByText(/partial · USD.*dữ liệu cũ/).waitFor();
  await cleanup();
  cleanup = undefined;
  assert.deepEqual(issues, []);
  console.log(JSON.stringify({ catalog: [12, 17], templateWorkloadPricing: true, canvas: true, dragAndDrop: true, layoutHashPreserved: true, invalidInput: true, undoRedo: true, nesting: true, reparent: true, cascadeDelete: true,
    conflictRecovery: true, restore: true, stress: { nodes: 100, edges: 150, browserMountMs: render, panFps } }));
} catch (error) {
  if (page) {
    const state = await page.locator('.studio-top, .studio-alert, .studio-counter').allTextContents();
    if (state.length) console.error('Studio smoke checkpoint', state);
  }
  throw error;
} finally {
  try { await cleanup?.(); } finally { await browser.close(); }
}
