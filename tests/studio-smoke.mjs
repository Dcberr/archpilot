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
  async function choose(control, option) {
    await page.getByRole('combobox', { name: control, exact: true }).click();
    await page.getByRole('listbox').getByRole('option', { name: option, exact: true }).click();
  }
  async function addFromLibrary(name) {
    const row = page.getByRole('button', { name, exact: true });
    await row.press('Enter');
    await page.getByRole('dialog', { name, exact: true }).getByRole('button', { name: 'Thêm vào canvas', exact: true }).click();
  }
  const issues = [];
  page.on('pageerror', error => issues.push(error.message));
  await page.goto(root + '/projects');
  await page.getByRole('button', { name: 'Đăng nhập qua Cognito local' }).click();
  await page.locator('input[name=username]').fill('alice');
  await page.locator('input[name=password]').fill('ArchPilot-Local-02!');
  const exchange = page.waitForResponse(response => response.url().endsWith('/oauth2/token') && response.request().method() === 'POST');
  await page.locator('button[type=submit], input[type=submit]').first().click();
  await page.getByRole('heading', { name: 'Project của bạn' }).waitFor();
  await page.getByRole('button', { name: 'Chuyển sang giao diện sáng' }).click();
  await page.locator('html[data-theme=light]').waitFor();
  const lightSelect = page.getByRole('combobox', { name: 'AWS Region', exact: true });
  await lightSelect.click();
  const regionList = page.getByRole('listbox');
  await regionList.waitFor();
  assert.equal(await regionList.evaluate(menu => getComputedStyle(menu).backgroundColor),'rgb(255, 255, 255)');
  await page.getByLabel('Tên project').click();
  await regionList.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(()=>localStorage.getItem('archpilot-theme')),'light');
  await page.setViewportSize({width:1280,height:720});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));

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
  const rename = page.getByRole('button', { name: 'Đổi tên' });
  await rename.click();
  const renameDialog = page.getByRole('dialog', { name: 'Đổi tên project' });
  const nameField = renameDialog.getByRole('textbox', { name: 'Tên project mới' });
  assert.equal(await nameField.inputValue(), name);
  await nameField.fill(name + ' updated');
  await renameDialog.getByRole('button', { name: 'Lưu tên' }).click();
  await page.getByRole('heading', { name: name + ' updated' }).waitFor();
  await page.getByRole('button', { name: 'Mở Architecture Studio' }).click();
  await page.getByRole('textbox', { name: 'Tìm dịch vụ AWS' }).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  const awsIcon = page.getByRole('button',{name:'Lambda Function',exact:true}).locator('img');
  await awsIcon.waitFor();
  assert.match(await awsIcon.getAttribute('src'),/aws-icons\/lambda-function\.svg$/);
  await awsIcon.evaluate(img=>img.decode());
  const subnetIcon = page.getByRole('button', { name: 'Subnet', exact: true }).locator('svg[data-network-symbol="subnet"]');
  const azIcon = page.getByRole('button', { name: 'Availability Zone', exact: true }).locator('svg[data-network-symbol="availability-zone"]');
  const securityIcon = page.getByRole('button', { name: 'Security Group', exact: true }).locator('img');
  await subnetIcon.waitFor();
  await azIcon.waitFor();
  await securityIcon.evaluate(img => img.decode());
  assert.equal(await securityIcon.getAttribute('src'), '/aws-icons/general-shield-light.svg');
  for (const icon of [subnetIcon, azIcon, securityIcon]) {
    assert.equal(await icon.evaluate(node => getComputedStyle(node.parentElement).backgroundColor), 'rgba(0, 0, 0, 0)');
  }
  await page.setViewportSize({width:680,height:900});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Narrow workspace should stay within the viewport');
  await page.setViewportSize({width:1440,height:900});
  if (process.env.DESIGN_SCREENSHOTS) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({path:'.local/design/studio-light.png'});
  }
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
  await page.locator('html[data-theme=dark]').waitFor();
  await page.waitForFunction(() => document.querySelector('img[src="/aws-icons/general-shield-dark.svg"]')?.complete);
  assert.equal(await securityIcon.getAttribute('src'), '/aws-icons/general-shield-dark.svg');
  assert.equal(await page.locator('.studio-palette-item button').first().evaluate(button=>getComputedStyle(button).backgroundColor),'rgb(17, 26, 42)');
  assert.equal(await page.locator('.react-flow').evaluate(canvas=>getComputedStyle(canvas).backgroundColor),'rgb(16, 26, 43)');
  if (process.env.DESIGN_SCREENSHOTS) await page.screenshot({path:'.local/design/studio-dark.png'});

  const paletteSearch = page.getByRole('textbox', { name: 'Tìm dịch vụ AWS' });
  const groupFilter = page.getByRole('combobox', { name: 'Nhóm dịch vụ' });
  const workspaceCanvas = page.getByRole('region', { name: 'Canvas kiến trúc' });
  const splitter = page.getByRole('separator', { name: 'Chiều rộng Inspector' });
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await choose('Nhóm dịch vụ', 'Compute');
  await paletteSearch.fill('Lambda');
  const lambdaRow = page.getByRole('button', { name: 'Lambda Function', exact: true });
  await lambdaRow.hover();
  const awsHint = page.getByRole('tooltip').filter({ hasText: 'Chạy hàm theo yêu cầu' });
  await awsHint.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Chi tiết Lambda Function' }).count(), 0);
  assert.equal(await lambdaRow.locator('.ap-resource-icon').evaluate(icon => getComputedStyle(icon).backgroundColor), 'rgba(0, 0, 0, 0)');
  await lambdaRow.click();
  const lambdaGuide = page.getByRole('dialog', { name: 'Lambda Function', exact: true });
  for (const name of ['Công dụng', 'Khi nào nên dùng', 'Thường dùng cùng']) {
    await lambdaGuide.getByRole('heading', { name, exact: true }).waitFor();
  }
  await lambdaGuide.getByRole('link', { name: /Tài liệu AWS/ }).waitFor();
  await page.keyboard.press('Escape');
  await lambdaGuide.waitFor({ state: 'hidden' });
  assert.equal(await lambdaRow.evaluate(row => document.activeElement === row), true);
  const openWidth = (await workspaceCanvas.boundingBox()).width;
  await page.getByRole('button', { name: 'Thu gọn danh mục AWS' }).press('Enter');
  assert.equal(await paletteSearch.isVisible(), false);
  assert.ok((await workspaceCanvas.boundingBox()).width > openWidth);
  await page.getByRole('button', { name: 'Mở danh mục AWS' }).press('Enter');
  assert.equal(await paletteSearch.inputValue(), 'Lambda');
  assert.equal((await groupFilter.textContent()).trim(), 'Compute');
  await lambdaRow.waitFor();
  await choose('Nhóm dịch vụ', 'Tất cả nhóm');
  await paletteSearch.fill('');

  await splitter.press('Home');
  assert.equal((await inspector.boundingBox()).width, 280);
  await splitter.press('ArrowLeft');
  assert.equal(await splitter.getAttribute('aria-valuenow'), '296');
  const grip = await splitter.boundingBox();
  const gripX = grip.x + grip.width / 2;
  const gripY = grip.y + grip.height / 2;
  await page.mouse.move(gripX, gripY);
  await page.mouse.down();
  await page.mouse.move(gripX - 56, gripY, { steps: 8 });
  await page.mouse.up();
  assert.equal((await inspector.boundingBox()).width, 352);
  await splitter.press('End');
  assert.equal((await inspector.boundingBox()).width, 480);
  await page.setViewportSize({ width: 1280, height: 720 });
  assert.ok((await workspaceCanvas.boundingBox()).width >= 500);
  await page.setViewportSize({ width: 680, height: 900 });
  assert.equal(await splitter.isVisible(), false);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal((await inspector.boundingBox()).width, 480);
  assert.equal((await api(path + '/draft')).revision, 0);

  await page.getByRole('button', { name: 'Thu gọn danh mục AWS' }).click();
  await page.getByRole('button', { name: '← Projects' }).click();
  await page.getByRole('button', { name: 'Mở Architecture Studio' }).click();
  await page.getByRole('button', { name: 'Mở danh mục AWS' }).waitFor();
  assert.equal((await inspector.boundingBox()).width, 480);
  await page.getByRole('button', { name: 'Mở danh mục AWS' }).click();
  await splitter.press('Home');
  await splitter.press('ArrowLeft');
  await splitter.press('ArrowLeft');
  await splitter.press('ArrowLeft');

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
  await addFromLibrary('Lambda Function');
  const memory = page.getByRole('spinbutton', { name: 'Bộ nhớ Lambda' });
  await memory.fill('127');
  await page.getByText('Cần sửa dữ liệu', { exact: true }).waitFor();
  assert.equal((await api(path + '/draft')).revision, 0);
  const validation = page.locator('#studio-validation');
  const issue = validation.getByRole('article', { name: 'Lambda Function · Giá trị cấu hình không hợp lệ' });
  await issue.getByRole('heading', { name: 'Lambda Function' }).waitFor();
  await issue.getByText('Nhập giá trị từ 128 đến 10.240 MB.', { exact: true }).waitFor();
  assert.equal(await issue.getByText('CONFIG_TYPE_OR_RANGE', { exact: true }).isVisible(), false);
  await issue.getByText('Chi tiết kỹ thuật', { exact: true }).click();
  await issue.getByText('CONFIG_TYPE_OR_RANGE', { exact: true }).waitFor();
  await issue.getByText('/nodes/0/config/MemorySize', { exact: true }).waitFor();
  await issue.getByText('Chi tiết kỹ thuật', { exact: true }).click();
  if (process.env.DESIGN_SCREENSHOTS) await issue.locator('..').screenshot({ path: '.local/design/studio-validation.png' });
  await issue.getByRole('button', { name: 'Mở cài đặt liên quan' }).click();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Bộ nhớ Lambda');
  await memory.fill('256');
  assert.equal((await saved()).snapshot.nodes[0].config.MemorySize, 256);
  await issue.waitFor({ state: 'detached' });
  const warning = validation.getByRole('article', { name: 'Lambda Function · Thiếu đơn vị yêu cầu tính phí' });
  await warning.getByText('Cảnh báo', { exact: true }).waitFor();
  await warning.getByText(/Nhập số đơn vị AWS tính phí/).waitFor();
  await page.getByText('Kiểm tra kiến trúc', { exact: true }).click();
  const hierarchy = await page.locator('.studio-inspector').evaluate(panel => {
    const px = selector => parseFloat(getComputedStyle(panel.querySelector(selector)).fontSize);
    return [px('h2'), px('.studio-section-title'), px('label'), px('.studio-subtitle')];
  });
  assert.ok(hierarchy.every((size, index) => index === 0 || size < hierarchy[index - 1]), hierarchy.join(' > '));

  await search.fill('Lambda');
  await page.getByRole('button', { name: 'Nhân bản' }).click();
  await page.getByText('2 resource · 0 nhóm · 0 kết nối').waitFor();
  await page.getByRole('button', { name: 'Hoàn tác', exact: true }).click();
  await page.getByText('1 resource · 0 nhóm · 0 kết nối').waitFor();
  await page.getByRole('button', { name: 'Làm lại', exact: true }).click();
  await page.getByText('2 resource · 0 nhóm · 0 kết nối').waitFor();
  const deleteNode = page.getByRole('button', { name: 'Xoá thành phần' });
  await deleteNode.click();
  const deleteDialog = page.getByRole('dialog', { name: 'Xoá thành phần' });
  await deleteDialog.waitFor();
  assert.equal(await deleteDialog.getByRole('button', { name: 'Hủy' }).evaluate(button => document.activeElement === button), true);
  await page.keyboard.press('Escape');
  await deleteDialog.waitFor({ state: 'hidden' });
  assert.equal(await deleteNode.evaluate(button => document.activeElement === button), true);
  assert.equal((await saved()).snapshot.nodes.length, 2);
  await deleteNode.click();
  await deleteDialog.getByRole('button', { name: 'Xoá', exact: true }).click();
  assert.equal((await saved()).snapshot.nodes.length, 1);
  await search.fill('HTTP API');
  await addFromLibrary('HTTP API');
  const first = await saved();
  const http = first.snapshot.nodes.find(node => node.resourceType === 'AWS::ApiGatewayV2::Api');
  const handler = first.snapshot.nodes.find(node => node.resourceType === 'AWS::Lambda::Function');
  await page.getByText('Kết nối thành phần', { exact: true }).click();
  const sourceSelect = page.getByRole('combobox', { name: 'Nguồn', exact: true });
  await sourceSelect.press('End');
  const sourceMenu = page.getByRole('listbox', { name: 'Nguồn' });
  await sourceMenu.waitFor();
  assert.equal(await sourceMenu.evaluate(menu => menu.matches(':popover-open')), true);
  assert.equal(await sourceMenu.evaluate(menu => getComputedStyle(menu).backgroundColor), 'rgb(24, 34, 52)');
  assert.equal(await sourceMenu.getByRole('option', { name: 'Chọn nguồn' }).getAttribute('aria-selected'), 'true');
  await sourceSelect.press('Escape');
  await sourceMenu.waitFor({ state: 'hidden' });
  assert.match(await sourceSelect.textContent(), /Chọn nguồn/);
  await sourceSelect.press('h');
  const active = await sourceSelect.getAttribute('aria-activedescendant');
  assert.equal(await sourceMenu.getByRole('option', { name: http.label }).getAttribute('id'), active);
  await sourceSelect.press('Enter');
  assert.match(await sourceSelect.textContent(), /HTTP API/);
  await choose('Đích', handler.label);
  await choose('Loại', 'invokes');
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
  const source = page.getByRole('button', { name: 'S3 Bucket', exact: true });
  const pane = page.locator('.react-flow__pane');
  await source.dragTo(pane, { targetPosition: { x: 40, y: 175 } });
  await page.getByText('3 resource · 0 nhóm · 1 kết nối').waitFor();
  assert.ok((await saved()).snapshot.nodes.some(node => node.resourceType === 'AWS::S3::Bucket'));


  await search.fill('');
  await addFromLibrary('VPC');
  await addFromLibrary('Availability Zone');
  await addFromLibrary('Subnet');
  await addFromLibrary('EC2 Instance');
  const instanceType = page.getByRole('combobox', { name: 'Loại máy EC2', exact: true });
  await instanceType.click();
  const instanceMenu = page.getByRole('listbox', { name: 'Loại máy EC2', exact: true });
  const instanceSearch = page.getByRole('combobox', { name: 'Tìm trong danh mục', exact: true });
  await instanceMenu.waitFor();
  assert.equal(await instanceMenu.evaluate(menu => getComputedStyle(menu.closest('[popover]')).backgroundColor), 'rgb(24, 34, 52)');
  await instanceSearch.fill('t3.micro');
  assert.equal(await instanceMenu.getByRole('option').count(), 1);
  await instanceSearch.press('Enter');
  await instanceMenu.waitFor({ state: 'hidden' });
  assert.equal((await saved()).snapshot.nodes.find(node => node.resourceType === 'AWS::EC2::Instance').config.InstanceType, 't3.micro');
  await page.getByRole('button', { name: 'Chuyển sang giao diện sáng' }).click();
  await page.locator('html[data-theme=light]').waitFor();
  await instanceType.click();
  await instanceSearch.fill('t3.');
  assert.equal(await instanceMenu.evaluate(menu => getComputedStyle(menu.closest('[popover]')).backgroundColor), 'rgb(255, 255, 255)');
  if (process.env.DESIGN_SCREENSHOTS) await page.locator('.ap-select-menu:popover-open').screenshot({ path: '.local/design/studio-instance-types.png' });
  await instanceSearch.press('Escape');
  await instanceMenu.waitFor({ state: 'hidden' });
  assert.equal(await instanceType.innerText(), 't3.micro');
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();

  const nested = await saved();
  assert.deepEqual(nested.snapshot.groups.map(group => group.kind), ['vpc', 'az', 'subnet']);
  for (const [kind, symbol] of [['az', 'availability-zone'], ['subnet', 'subnet']]) {
    const group = nested.snapshot.groups.find(item => item.kind === kind);
    await page.getByTestId('rf__node-' + group.id).locator('svg[data-network-symbol="' + symbol + '"]').waitFor();
  }
  const ec2 = nested.snapshot.nodes.find(node => node.resourceType === 'AWS::EC2::Instance');
  const subnet = nested.snapshot.groups.find(group => group.kind === 'subnet');
  assert.deepEqual(ec2.placement.subnetIds, [subnet.id]);
  await choose('Nhóm triển khai', 'Canvas gốc');
  assert.equal((await saved()).snapshot.nodes.find(node => node.id === ec2.id).placement, undefined);
  await choose('Nhóm triển khai', subnet.label);
  const ipv4 = page.getByRole('spinbutton', { name: 'Số địa chỉ IPv4 công khai' });
  await ipv4.fill('1');
  assert.equal((await ipv4.getAttribute('aria-describedby')) !== null, true);
  assert.equal((await saved()).snapshot.nodes.find(node => node.id === ec2.id).config.PublicIpv4Count, 1);
  await page.getByText('Chỉ số sử dụng và đơn vị', { exact: true }).click();
  const units = inspector.locator('.studio-unit-list');
  await units.getByText('Tổng số giờ sử dụng IPv4 công khai', { exact: true }).waitFor();
  assert.match(await units.textContent(), /giờ\/tháng/);
  assert.doesNotMatch(await units.textContent(), /publicIpv4Hours|hour\/month/);
  await page.getByText('Chỉ số sử dụng và đơn vị', { exact: true }).click();

  await page.getByText('Lưu lượng và yêu cầu', { exact: true }).click();
  const projectUsage = page.getByRole('group', { name: 'Mức sử dụng của dự án', exact: true });
  const resourceUsage = page.getByRole('group', { name: 'Mức sử dụng riêng: ' + ec2.label, exact: true });
  await projectUsage.getByRole('textbox', { name: 'Số giờ hoạt động', exact: true }).fill('720');
  await resourceUsage.getByText('Đang dùng số giờ hoạt động của dự án.', { exact: true }).waitFor();
  await resourceUsage.getByText('720 giờ/tháng', { exact: true }).waitFor();
  await resourceUsage.getByRole('button', { name: 'Số giờ hoạt động: đánh dấu chưa biết', exact: true }).click();
  let usageDraft = await saved();
  assert.deepEqual(usageDraft.snapshot.nodes.find(node => node.id === ec2.id).usageOverrides.operatingHours,
    { value: null, unit: 'hour/month', provenance: 'unknown' });
  await resourceUsage.getByText('Đã đánh dấu chưa biết. Không dùng giờ của dự án.', { exact: true }).waitFor();
  await resourceUsage.getByRole('textbox', { name: 'Số giờ hoạt động', exact: true }).fill('0');
  usageDraft = await saved();
  assert.equal(usageDraft.snapshot.nodes.find(node => node.id === ec2.id).usageOverrides.operatingHours.value, '0');
  await resourceUsage.getByRole('button', { name: 'Số giờ hoạt động: dùng giờ của dự án', exact: true }).click();
  const placed = await saved();
  assert.equal(placed.snapshot.nodes.find(node => node.id === ec2.id).usageOverrides.operatingHours, undefined);
  assert.equal(placed.snapshot.workload.operatingHours.value, '720');
  assert.deepEqual(placed.snapshot.nodes.find(node => node.id === ec2.id).placement.subnetIds, [subnet.id]);
  await page.getByText('Lưu lượng và yêu cầu', { exact: true }).click();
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
  await page.getByRole('button', { name: 'Mở bản server' }).click();
  await page.getByRole('dialog', { name: 'Mở bản server' }).getByRole('button', { name: 'Mở bản server' }).click();
  const refreshed = await saved();
  assert.equal(refreshed.snapshot.nodes[0].label, 'Remote revision');
  await page.getByRole('button', { name: 'Khôi phục Studio baseline' }).click();
  await page.getByRole('dialog', { name: 'Khôi phục phiên bản' }).getByRole('button', { name: 'Khôi phục' }).click();
  await page.waitForFunction(revision => document.querySelector('.studio-top span')?.textContent?.includes('R' + revision), refreshed.revision + 1);
  const restored = await saved();
  assert.equal(restored.snapshot.nodes[0].label, placed.snapshot.nodes[0].label);
  const vpc = restored.snapshot.groups.find(group => group.kind === 'vpc');
  await page.getByTestId('rf__node-' + vpc.id).press('Enter');
  await page.waitForFunction(() => {
    const labels = [...document.querySelectorAll('.studio-inspector label')];
    return labels.find(label => label.textContent.includes('Tên thành phần'))?.querySelector('input')?.value === 'VPC';
  });
  await page.getByRole('button', { name: 'Xoá thành phần' }).click();
  await deleteDialog.getByRole('button', { name: 'Xoá', exact: true }).click();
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
  await choose('AWS Region', 'N. Virginia');
  const template = (await api('/templates')).items.find(item => item.id === 'T-03');
  await choose('Kiến trúc mẫu', template.name);
  const templateCreated = page.waitForResponse(response => response.url().endsWith('/api/v1/projects') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Tạo project' }).click();
  const copied = await (await templateCreated).json();
  const templatePath = '/projects/' + copied.id;
  cleanup = () => api(templatePath, 'DELETE');
  assert.equal(copied.templateId, 'T-03');
  assert.equal(copied.region, 'us-east-1');
  await page.getByRole('button', {name:'Mở Architecture Studio'}).click();
  await page.getByText('Lưu lượng và yêu cầu',{exact:true}).click();
  await page.getByRole('textbox', { name: 'Ngân sách hằng tháng', exact: true }).fill('42.50');
  await page.getByText('Đã lưu',{exact:true}).waitFor();
  assert.equal((await api(templatePath + '/draft')).snapshot.constraints.monthlyBudget.value,'42.50');
  await page.getByText('Ước tính chi phí',{exact:true}).click();
  await page.getByRole('button',{name:'Tính chi phí'}).click();
  const cost = page.locator('.cost-panel');
  await cost.getByText('Ước tính một phần', { exact: true }).waitFor();
  await cost.getByText('Chi phí đã tính mỗi tháng', { exact: true }).waitFor();
  await cost.getByText('Dự phóng 12 tháng', { exact: true }).waitFor();
  await cost.getByText(/hạng mục đã tính · .* chưa tính/).waitFor();
  await cost.getByText('Application Load Balancer', { exact: true }).waitFor();
  if (process.env.DESIGN_SCREENSHOTS) {
    await page.getByRole('button', { name: 'Chuyển sang giao diện sáng' }).click();
    await page.locator('html[data-theme=light]').waitFor();
    await cost.screenshot({ path: '.local/design/studio-cost-light.png' });
    await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
    await page.locator('html[data-theme=dark]').waitFor();
  }
  await cost.getByText('Nguồn giá và giả định', { exact: true }).click();
  await cost.getByText('Công bố sớm nhất', { exact: true }).waitFor();
  await cost.getByText(/Bậc giá chỉ tính theo mức sử dụng/).waitFor();
  await cost.getByText('Nguồn giá và giả định', { exact: true }).click();
  await cost.getByText('Chi tiết đơn giá', { exact: true }).click();
  await cost.locator('summary').filter({ hasText: /^Giờ chạy ALB/ }).click();
  const awsPriceLink = cost.getByRole('link', { name: 'Bảng giá AWS' });
  await awsPriceLink.waitFor();
  assert.match(await awsPriceLink.getAttribute('href'), /pricing\.us-east-1\.amazonaws\.com/);
  await cost.getByText('Chi tiết đơn giá', { exact: true }).click();
  await cost.getByText('So sánh kịch bản', { exact: true }).click();
  await cost.getByRole('button', {name:'So sánh 1× / 2× / 5×'}).click();
  await cost.getByText('5× lưu lượng', { exact: true }).waitFor();
  await page.getByRole('textbox', { name: 'Ngân sách hằng tháng', exact: true }).fill('45.00');
  await page.getByText('Đã lưu',{exact:true}).waitFor();
  await cost.getByText('Bản nháp đã thay đổi', { exact: true }).waitFor();
  assert.equal(await cost.getByRole('button', { name: 'So sánh 1× / 2× / 5×' }).isDisabled(), true);
  // Sprint 6: review, stale state, version comparison, validated JSON and full-graph PNG.
  await page.getByText('Đánh giá kiến trúc',{exact:true}).click();
  const reviewPanel=page.locator('.review-panel');
  await reviewPanel.getByRole('button',{name:'Chạy đánh giá'}).click();
  const ssh=reviewPanel.locator('.review-card').filter({hasText:'Chính sách SSH cho phép nguồn công khai'}).first();
  await ssh.getByText('Cần khắc phục',{exact:true}).waitFor();
  await ssh.getByText('Bằng chứng và chi tiết kỹ thuật',{exact:true}).click();
  await ssh.getByRole('link',{name:'Tài liệu AWS ↗'}).waitFor();
  await ssh.getByRole('button',{name:'Định vị tài nguyên'}).click();
  await page.locator('.studio-selection-title').waitFor();
  await page.getByText('Phiên bản (0)',{exact:true}).click();
  await page.getByRole('textbox',{name:'Tên phiên bản Studio'}).fill('Review baseline');
  await page.getByRole('button',{name:'Lưu phiên bản Studio'}).click();
  await page.getByRole('button',{name:'Khôi phục Review baseline'}).waitFor();
  await page.getByRole('textbox',{name:'Ngân sách hằng tháng',exact:true}).fill('15.00');
  await page.getByText('Đã lưu',{exact:true}).waitFor();
  await reviewPanel.getByText('Bản thiết kế đã thay đổi · cần đánh giá lại',{exact:true}).waitFor();
  await page.getByRole('button',{name:'So sánh',exact:true}).click();
  const compare=page.getByRole('dialog',{name:'So sánh kiến trúc'});
  await compare.getByRole('button',{name:'So sánh hai bản'}).click();
  await compare.getByRole('heading',{name:'Thay đổi chi phí'}).waitFor();
  await compare.getByRole('heading',{name:'Thay đổi workload và yêu cầu'}).waitFor();
  await compare.getByText('Ngân sách hằng tháng',{exact:true}).waitFor();
  await compare.getByText('Vẫn tồn tại',{exact:true}).first().waitFor();
  await compare.getByRole('img',{name:'Bản cơ sở'}).waitFor();
  await compare.getByRole('img',{name:'Phương án'}).waitFor();
  if(process.env.DESIGN_SCREENSHOTS) await compare.screenshot({path:'.local/design/studio-compare-dark.png'});
  await compare.getByRole('button',{name:'Đóng so sánh'}).click();
  await page.getByRole('button',{name:'Chuyển sang giao diện sáng'}).click();
  await page.getByRole('button',{name:'Xuất',exact:true}).click();
  const exportDialog=page.getByRole('dialog',{name:'Xuất kiến trúc'});
  const jsonDownload=page.waitForEvent('download');
  await exportDialog.getByRole('button',{name:'Tải JSON'}).click();
  const json=JSON.parse(await readFile(await (await jsonDownload).path(),'utf8'));
  assert.deepEqual(json,(await api(templatePath+'/draft')).snapshot);
  const reportDownload=page.waitForEvent('download');
  await exportDialog.getByRole('button',{name:'Tải báo cáo JSON'}).click();
  const analysisReport=JSON.parse(await readFile(await (await reportDownload).path(),'utf8'));
  assert.deepEqual(analysisReport.snapshot,json);
  assert.equal(analysisReport.analysis.review.coverage.ruleCount,8);
  assert.equal(analysisReport.analysis.estimate.id,analysisReport.analysis.review.estimateId);
  const pngDownload=page.waitForEvent('download');
  await exportDialog.getByRole('button',{name:'Tải PNG'}).click();
  const png=await readFile(await (await pngDownload).path());
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  assert.ok(png.readUInt32BE(16)>1000 && png.readUInt32BE(20)>500);
  await exportDialog.getByRole('button',{name:'Đóng',exact:true}).click();
  // Sprint 7 Agent fixture on the production Studio and persisted SSE API.
  await page.getByText('Trợ lý kiến trúc AI',{exact:true}).click();
  const agentPanel=page.locator('.agent-panel');
  await agentPanel.getByRole('textbox',{name:'Tin nhắn trợ lý'}).fill('Đánh giá rủi ro và chi phí RDS');
  await agentPanel.getByRole('button',{name:'Gửi yêu cầu'}).click();
  await agentPanel.getByRole('heading',{name:'Chi phí đã tính',exact:true}).waitFor({timeout:30_000});
  await agentPanel.getByRole('heading',{name:'Kết quả đánh giá',exact:true}).waitFor();
  await agentPanel.getByText(/Nguồn tham khảo \(\d+\)/).waitFor();
  await agentPanel.getByText(/Nguồn tham khảo \(\d+\)/).click();
  assert.ok(await agentPanel.getByRole('link').first().isVisible());
  assert.deepEqual((await api(templatePath+'/draft')).snapshot,json);
  await agentPanel.getByRole('textbox',{name:'Tin nhắn trợ lý'}).fill('Bật MultiAZ cho RDS');
  await agentPanel.getByRole('button',{name:'Gửi yêu cầu'}).click();
  const preview=agentPanel.locator('.agent-evidence').filter({has:page.getByRole('heading',{name:'Phương án xem trước',exact:true})});
  await preview.getByText('Bản xem trước',{exact:true}).waitFor({timeout:30_000});
  await preview.getByText(/hạng mục|chưa tính/).waitFor();
  assert.deepEqual((await api(templatePath+'/draft')).snapshot,json);
  assert.equal(await agentPanel.getByRole('button',{name:'Áp dụng',exact:true}).count(),0);
  if(process.env.DESIGN_SCREENSHOTS)await agentPanel.screenshot({path:'.local/design/studio-agent-light.png'});

  await cleanup();
  cleanup = undefined;
  assert.deepEqual(issues, []);
  console.log(JSON.stringify({ catalog: [12, 17], templateWorkloadPricing: true, architectureReview: true, agentConversation: true, agentProposal: true, versionComparison: true, jsonPngExport: true, workspacePanels: true, sharedDialogs: true, themedSelectOptions: true, serviceGuides: true, networkIcons: true, searchableInstanceTypes: true, localizedUsageFields: true, actionableValidation: true, canvas: true, dragAndDrop: true, layoutHashPreserved: true, invalidInput: true, undoRedo: true, nesting: true, reparent: true, cascadeDelete: true,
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
