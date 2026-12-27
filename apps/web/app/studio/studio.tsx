'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider,
  useNodesState, useReactFlow, type Connection, type Edge, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './studio.css';
import { studioApi } from './api';
import { addEntity, compatibleParent, entities, getEntity, groupType, id, parentOf, placeIn, relationOptions, removeEntity, updateEntity, world } from './graph';
import { WorkloadPanel } from './workload';
import { ConfigInspector } from './inspector';
import { useDraft } from './use-draft';
import type { CatalogResource, Draft, Entity, Graph, Link, Point, ServiceCatalog, Version } from './types';

type StudioProps = { project: { id: string; name: string }; initial: Draft; versions: Version[]; token: string; onBack: () => void };
type CostResult = { revision: number; pricingSnapshotId: string; pricingPublicationOldest: string; knownMonthlySubtotal: string; annualProjection: string;
  status: string; coverage: { priced: number; missing: number }; scope: string; byResource: Record<string,string>; byService: Record<string,string>;
  items: { id: string; resourceId: string; meter: string; subtotal: string; sku: string; quantity: string; unit: string; source: string; effectiveDate: string; tiers: { rateCode: string; quantity: string; rate: string; subtotal: string }[] }[];
  missing: { id: string; resourceId: string; meter: string; reason: string }[] };
type ScenarioResult = { revision: number; pricingSnapshotId: string; scenarios: (CostResult & { trafficMultiplier: string; knownMonthlyDelta: string | null; scalingPolicy: string; changes: { id: string; meter: string; baselineQuantity: string | null; scenarioQuantity: string | null }[] })[] };
type Tile = Node<{ label: string; type: string; icon: string; group: boolean }, 'tile'>;
const nodeTypes = { tile: TileView };
const canConnect = (connection: Connection | Edge) => Boolean(connection.source && connection.target && connection.source !== connection.target);
const statuses = { saved: 'Đã lưu', dirty: 'Chưa lưu', saving: 'Đang lưu', conflict: 'Xung đột phiên bản', failed: 'Lưu thất bại', invalid: 'Cần sửa dữ liệu' };

function TileView({ data }: NodeProps<Tile>) {
  return <div className={data.group ? 'studio-boundary' : 'studio-tile'}>
    <Handle type="target" position={Position.Left} />
    <span className="studio-icon">{data.icon}</span>
    <div><small>{data.type}</small><strong>{data.label || '(Chưa đặt tên)'}</strong></div>
    <Handle type="source" position={Position.Right} />
  </div>;
}

function toFlow(graph: Graph, catalog: ServiceCatalog, selected: string | null): Tile[] {
  const order = ['vpc', 'az', 'subnet'];
  const groups = [...graph.groups].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const definitions = new Map(catalog.resources.map(item => [item.type, item]));
  return [...groups, ...graph.nodes].map((item, index) => {
    const info = definitions.get(item.resourceType ?? (item.kind === 'az' ? 'logical:az' : ''));
    const parentId = parentOf(item);
    const group = groupType(item);
    const layout = graph.layout[item.id];
    return {
      id: item.id, type: 'tile', parentId, selected: selected === item.id, zIndex: group ? order.indexOf(item.kind) : 4,
      position: layout ? { x: layout.x, y: layout.y } : parentId
        ? { x: 24 + (index % 3) * 20, y: 58 + (index % 5) * 72 }
        : { x: 40 + (index % 4) * 210, y: 48 + Math.floor(index / 4) * 125 },
      style: group ? { width: layout?.width ?? 360, height: layout?.height ?? 235 } : { width: 158 },
      data: { label: item.label, type: info?.name ?? item.kind, icon: info?.icon ?? 'EXT', group },
    };
  });
}

function toEdge(link: Link, selected: string | null): Edge {
  const marker = { type: MarkerType.ArrowClosed, color: '#6688bb' };
  return {
    id: link.id, source: link.sourceId, target: link.targetId, label: link.label || link.type, markerEnd: marker,
    markerStart: link.direction === 'bidirectional' ? marker : undefined, selected: selected === link.id, zIndex: 3,
    style: { stroke: selected === link.id ? '#8dbdff' : '#6688bb', strokeDasharray: link.type === 'annotates' ? '5 4' : undefined },
    labelStyle: { fill: '#d1e1ff', fontSize: 10 }, labelBgStyle: { fill: '#172840', fillOpacity: 0.95 },
  };
}

export default function Studio(props: StudioProps) {
  const [catalog, setCatalog] = useState<ServiceCatalog>();
  const [error, setError] = useState('');
  const { initial, token } = props;
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ version: initial.snapshot.catalogVersion, region: initial.snapshot.region });
    void studioApi<ServiceCatalog>('/catalog/services?' + query, token)
      .then(value => { if (active) setCatalog(value); })
      .catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, [initial, token]);
  if (!catalog) return <main><button onClick={props.onBack}>Về danh sách project</button>
    <p role={error ? 'alert' : 'status'}>{error || 'Đang tải catalog…'}</p></main>;
  return <ReactFlowProvider><Editor {...props} catalog={catalog} /></ReactFlowProvider>;
}

function Editor({ project, initial, versions, token, onBack, catalog: initialCatalog }: StudioProps & { catalog: ServiceCatalog }) {
  const [catalog, setCatalog] = useState(initialCatalog);
  const runtime = useDraft(project.id, token, initial);
  const { graph, commit, locked } = runtime;
  const flow = useReactFlow<Tile>();
  const [selected, setSelected] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState(toFlow(graph, catalog, null));
  const renderedEdges = useMemo(() => graph.edges.map(link => toEdge(link, selected)), [graph.edges, selected]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [detail, setDetail] = useState<CatalogResource>();
  const [estimate, setEstimate] = useState<CostResult>();
  const [scenarios, setScenarios] = useState<ScenarioResult>();
  const [estimating, setEstimating] = useState(false);
  const [history, setHistory] = useState(versions);
  const [error, setError] = useState('');
  const [linkSource, setLinkSource] = useState('');
  const [linkTarget, setLinkTarget] = useState('');
  const [linkType, setLinkType] = useState('');
  const [layoutBusy, setLayoutBusy] = useState(false);
  const active = getEntity(graph, selected);
  const activeLink = graph.edges.find(link => link.id === selected);
  useEffect(() => {
    if (graph.catalogVersion === catalog.version) return;
    let active = true;
    const query = new URLSearchParams({version:graph.catalogVersion,region:graph.region});
    void studioApi<ServiceCatalog>('/catalog/services?' + query,token)
      .then(value => { if (active) setCatalog(value); })
      .catch(error => { if (active) setError(String(error)); });
    return () => { active = false; };
  }, [graph.catalogVersion,graph.region,catalog.version,token]);
  const definition = catalog.resources.find(item => item.type === (active?.resourceType ?? (active?.kind === 'az' ? 'logical:az' : '')));
  const compatibleLinks = relationOptions(catalog, getEntity(graph, linkSource), getEntity(graph, linkTarget));
  const all = entities(graph);
  const service = catalog.families.find(item => item.id === detail?.familyId);
  const selectionRef = useRef(selected);
  useEffect(() => { selectionRef.current = selected; }, [selected]);
  useEffect(() => setNodes(previous => {
    const measurements = new Map(previous.map(node => [node.id, node.measured]));
    return toFlow(graph, catalog, selectionRef.current).map(node => ({ ...node, measured: measurements.get(node.id) }));
  }), [graph, catalog, setNodes]);
  useEffect(() => setNodes(previous => previous.map(node => node.selected === (node.id === selected)
    ? node : { ...node, selected: node.id === selected })), [selected, setNodes]);
  const gestures = useRef({ connect: connectHandle, position: persistPositions });
  useEffect(() => { gestures.current = { connect: connectHandle, position: persistPositions }; });
  const changeNodes = useCallback((changes: NodeChange<Tile>[]) => {
    const next = changes.find(change => change.type === 'select' && change.selected);
    if (next?.type === 'select') setSelected(next.id);
    const geometry = changes.filter(change => change.type !== 'remove' && change.type !== 'select');
    if (geometry.length) onNodesChange(geometry);
    const positions = changes.flatMap(change =>
      change.type === 'position' && change.dragging !== true && change.position
        ? [{ id: change.id, point: change.position }] : []);
    if (positions.length) gestures.current.position(positions);
  }, [onNodesChange]);
  const connectFlow = useCallback((connection: Connection) => gestures.current.connect(connection), []);
  function persistPositions(positions: { id: string; point: Point }[]) {
    const current = runtime.currentGraph();
    const layout = { ...current.layout };
    let changed = false;
    for (const { id, point } of positions) {
      const entity = getEntity(current, id);
      if (!entity || (layout[id]?.x === point.x && layout[id]?.y === point.y)) continue;
      const view = flow.getNode(id);
      layout[id] = {
        ...(groupType(entity) ? { width: view?.measured?.width ?? 360, height: view?.measured?.height ?? 235 } : {}),
        ...layout[id], ...point,
      };
      changed = true;
    }
    if (changed) commit({ ...current, layout });
  }

  function add(resource: CatalogResource, point?: Point, target?: Entity) {
    const current = runtime.currentGraph();
    let parent = target ?? (compatibleParent(current, resource, active) && active && groupType(active) ? active : undefined);
    if (!parent && (resource.kind === 'az' || resource.kind === 'subnet')) {
      const choices = current.groups.filter(item => compatibleParent(current, resource, item));
      if (choices.length === 1) parent = choices[0];
    }
    if (locked || !compatibleParent(current, resource, parent)) {
      setError(resource.kind === 'az' ? 'Chọn hoặc thả vào VPC.' : resource.kind === 'subnet' ? 'Chọn hoặc thả vào Availability Zone.' : 'Không thể đặt resource trong nhóm này.');
      return;
    }
    if (resource.kind === 'az' && current.groups.filter(item => item.kind === 'az' && item.parentId === parent?.id).length >= 2) {
      setError('VPC đã có hai Availability Zone trong phạm vi MVP.'); return;
    }
    const base = parent ? world(current, parent) : { x: 0, y: 0 };
    const siblings = entities(current).filter(item => parentOf(item) === parent?.id).length;
    const local = point ? { x: point.x - base.x, y: point.y - base.y } :
      { x: 24 + (siblings % (parent ? 1 : 3)) * 200, y: 56 + Math.floor(siblings / (parent ? 1 : 3)) * 82 };
    const created = addEntity(current, resource, local, parent);
    commit(created.graph);
    setSelected(created.entity.id);
    setError('');
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const resource = catalog.resources.find(item => item.type === event.dataTransfer.getData('application/archpilot-resource'));
    if (!resource) return;
    const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const intersecting = flow.getIntersectingNodes({ ...point, width: 1, height: 1 }).reverse()
      .map(item => getEntity(graph, item.id)).filter((item): item is Entity => Boolean(item && groupType(item)));
    const parent = intersecting.find(item => compatibleParent(graph, resource, item));
    if (intersecting.length && !parent && resource.placement !== 'none' && resource.kind !== 'vpc') {
      setError('Vị trí thả không phù hợp với resource.'); return;
    }
    add(resource, point, parent);
  }

  function updateLink(changes: Partial<Link>) {
    if (activeLink) commit({ ...graph, edges: graph.edges.map(link => link.id === activeLink.id ? { ...link, ...changes } : link) });
  }
  function connect(source: string, target: string, type: string) {
    const allowed = relationOptions(catalog, getEntity(graph, source), getEntity(graph, target));
    if (!allowed.includes(type)) { setError('Kết nối không phù hợp với catalog.'); return; }
    if (graph.edges.some(link => link.sourceId === source && link.targetId === target && link.type === type)) {
      setError('Kết nối này đã tồn tại.'); return;
    }
    const value: Link = { id: id(), sourceId: source, targetId: target, type, direction: 'forward' };
    commit({ ...graph, edges: [...graph.edges, value] });
    setSelected(value.id);
    setError('');
  }
  function connectHandle(connection: Connection) {
    const allowed = relationOptions(catalog, getEntity(graph, connection.source), getEntity(graph, connection.target));
    if (allowed.length === 1) connect(connection.source, connection.target, allowed[0]);
    else if (allowed.length > 1) {
      setLinkSource(connection.source); setLinkTarget(connection.target); setLinkType(allowed[0]);
      setError('Chọn kiểu kết nối trong Inspector rồi bấm Thêm kết nối.');
    }
  }
  function reparent(parentId: string) {
    if (!active || !definition) return;
    const parent = getEntity(graph, parentId);
    if (!compatibleParent(graph, definition, parent)) { setError('Nhóm đích không phù hợp.'); return; }
    const { parentId: _oldParent, placement: _oldPlacement, ...item } = active;
    const place = placeIn(graph, definition.placement, parent);
    const moved: Entity = { ...item,
      ...(groupType(active) && parent ? { parentId: parent.id } : {}),
      ...(place ? { placement: place } : {}),
    };
    const position = parent ? { x: 24, y: 56 } : world(graph, active);
    commit({ ...updateEntity(graph, moved), layout: { ...graph.layout, [moved.id]: { ...graph.layout[moved.id], ...position } } });
    setError('');
  }
  function duplicate() {
    if (!active || groupType(active)) return;
    const created = { ...structuredClone(active), id: id(), label: active.label + ' (bản sao)' };
    const before = graph.layout[active.id] ?? { x: 0, y: 0 };
    commit({ ...graph, nodes: [...graph.nodes, created], layout: { ...graph.layout, [created.id]: { ...before, x: before.x + 28, y: before.y + 42 } } });
    setSelected(created.id);
  }
  function remove() {
    if (!selected) return;
    if (active && groupType(active) && !confirm('Xoá nhóm và các nhóm con? Resource sẽ được giữ lại và phạm vi được cập nhật.')) return;
    commit(removeEntity(graph, selected));
    setSelected(null);
  }
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    if (target.matches('input,textarea,select,button,[contenteditable=true]')) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault(); runtime.travel(event.shiftKey ? 'redo' : 'undo');
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault(); remove();
    }
  }
  async function autoLayout() {
    if (layoutBusy) return;
    setLayoutBusy(true);
    setError('');
    try {
      const { arrange } = await import('./auto-layout');
      const result = await arrange(graph);
      if (runtime.currentGraph() === graph) {
        commit(result); window.setTimeout(() => { void flow.fitView({ duration: 160 }); }, 50);
      }
    }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setLayoutBusy(false); }
  }
  function exportLocal() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(graph, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'archpilot-draft.json'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const visible = catalog.resources.filter(resource => {
    const family = catalog.families.find(item => item.id === resource.familyId);
    return (!category || family?.category === category) &&
      [resource.name, resource.type, family?.name, resource.role].some(item => item?.toLowerCase().includes(query.trim().toLowerCase()));
  });
  const linkOptions = relationOptions(catalog, getEntity(graph, activeLink?.sourceId), getEntity(graph, activeLink?.targetId));

  return <main className="studio" onKeyDown={keyboard}>
    <header className="studio-top">
      <div><button disabled={locked || runtime.status === 'saving'} onClick={() => { if (!runtime.dirty || confirm('Rời Studio và bỏ các chỉnh sửa chưa lưu?')) onBack(); }}>← Projects</button>
        <div><h1>{project.name}</h1><span>{graph.region} · R{runtime.revision}</span></div></div>
      <div className="studio-actions">
        <button disabled={!runtime.canUndo || locked} onClick={() => runtime.travel('undo')}>Hoàn tác</button>
        <button disabled={!runtime.canRedo || locked} onClick={() => runtime.travel('redo')}>Làm lại</button>
        <button disabled={layoutBusy || locked} onClick={() => void autoLayout()}>Tự bố trí</button>
        <button disabled={!runtime.dirty || locked || runtime.status === 'conflict'} onClick={() => void runtime.flush()}>Lưu ngay</button>
        <span aria-live="polite" className="studio-status">{statuses[runtime.status]}</span>
      </div>
    </header>
    {(error || runtime.message) && <p className="studio-alert" role="alert">{error || runtime.message}</p>}
    {runtime.status === 'conflict' && <div className="studio-alert studio-actions">
      <span>Server có revision mới. Bản chỉnh sửa của bạn vẫn ở canvas.</span>
      <button onClick={exportLocal}>Tải bản local</button>
      <button disabled={locked} onClick={() => { if (confirm('Bỏ bản chỉnh sửa local và mở draft mới nhất?')) void runtime.resolve(false); }}>Mở bản server</button>
      <button disabled={locked} onClick={() => { if (confirm('Dùng toàn bộ bản local để thay draft mới nhất?')) void runtime.resolve(true); }}>Lưu đè bằng bản local</button>
    </div>}
    <div className="studio-grid">
      <aside className="studio-panel" aria-label="Danh mục AWS">
        <h2>Danh mục AWS</h2>
        <input aria-label="Tìm dịch vụ AWS" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm dịch vụ…" />
        <select aria-label="Nhóm dịch vụ" value={category} onChange={e => setCategory(e.target.value)}>
          <option value="">Tất cả nhóm</option>{[...new Set(catalog.families.map(item => item.category))].map(item => <option key={item}>{item}</option>)}
        </select>
        {detail && <div className="studio-detail"><button className="studio-close" aria-label="Đóng chi tiết" onClick={() => setDetail(undefined)}>×</button>
          <h3>{detail.name}</h3><p>{service?.useCase}</p><p>{detail.role} · {detail.scope === 'global' ? 'Global' : graph.region}</p>
          <a href={detail.docsUrl} target="_blank" rel="noreferrer">Tài liệu AWS ↗</a>
          <p>{detail.pricingDimensions.length ? detail.pricingDimensions.join(', ') : 'Không có meter trực tiếp'}</p>
          <button onClick={() => add(detail)} disabled={locked}>Thêm vào canvas</button>
        </div>}
        <div className="studio-palette">
          {visible.map(item => <div key={item.type} className="studio-palette-item">
            <button type="button" draggable={!locked} disabled={locked} onDragStart={e => {
              e.dataTransfer.setData('application/archpilot-resource', item.type); e.dataTransfer.effectAllowed = 'copy';
            }} onClick={() => add(item)} aria-label={'Thêm ' + item.name}>
              <span className="studio-icon">{item.icon}</span>{item.name}
            </button>
            <button type="button" aria-label={'Chi tiết ' + item.name} onClick={() => setDetail(item)}>ⓘ</button>
          </div>)}
          {!visible.length && <p>Không tìm thấy dịch vụ.</p>}
        </div>
      </aside>
      <section className="studio-canvas" aria-label="Canvas kiến trúc" onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }} onDrop={drop}>
        <div className="studio-counter">{graph.nodes.length} resource · {graph.groups.length} nhóm · {graph.edges.length} kết nối</div>
        <ReactFlow nodes={nodes} edges={renderedEdges} nodeTypes={nodeTypes} onNodesChange={changeNodes}
        onNodeClick={(_, item) => setSelected(item.id)} onEdgeClick={(_, edge) => setSelected(edge.id)}
        onPaneClick={() => { setSelected(null); setError(''); }}
        onConnect={connectFlow} isValidConnection={canConnect}
        nodesDraggable={!locked} nodesConnectable={!locked} deleteKeyCode={null}
        elevateNodesOnSelect={false} panOnScroll zoomOnScroll={false} minZoom={0.06} maxZoom={2} fitView colorMode="dark">
          <Background color="#283b59" gap={22} /><Controls /><MiniMap zoomable pannable nodeColor="#5483bd" />
        </ReactFlow>
      </section>
      <aside className="studio-panel studio-inspector" aria-label="Inspector">
        <h2>Inspector</h2>
        {active && <fieldset disabled={locked}>
          <ConfigInspector entity={active} resource={definition} options={catalog.options?.filter(item => item.resourceType === active.resourceType && (item.region === graph.region || item.region === 'global'))} onChange={next => commit(updateEntity(graph, next))} />
          {definition && (definition.placement !== 'none' || active.kind === 'az' || active.kind === 'subnet') && <label>Nhóm triển khai
            <select aria-label="Nhóm triển khai" value={parentOf(active) ?? ''} onChange={event => reparent(event.target.value)}>
              {!groupType(active) && <option value="">Canvas gốc</option>}
              {graph.groups.filter(item => item.id !== active.id && compatibleParent(graph, definition, item)).map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
            </select></label>}
          {definition && ['twoZones', 'optionalSubnets'].includes(definition.placement) && <fieldset>
            <legend>Subnet ứng viên</legend>
            {graph.groups.filter(item => item.kind === 'subnet').map(subnet => <label className="studio-check" key={subnet.id}>
              <input type="checkbox" checked={active.placement?.subnetIds?.includes(subnet.id) ?? false} onChange={event => {
                const next = new Set(active.placement?.subnetIds ?? []);
                if (event.target.checked) next.add(subnet.id); else next.delete(subnet.id);
                const vpcs = new Set([...next].map(item => getEntity(graph, getEntity(graph, item)?.parentId)?.parentId));
                if (next.size > 2 || vpcs.size > 1) { setError('Chọn tối đa hai subnet cùng VPC.'); return; }
                const vpcId = [...vpcs][0] ?? active.placement?.vpcId;
                setError('');
                const updated = { ...active, placement: { ...(vpcId ? { vpcId } : {}), subnetIds: [...next] } };
                const anchor = getEntity(graph, parentOf(updated));
                const base = anchor ? world(graph, anchor) : { x: 0, y: 0 };
                const position = world(graph, active);
                commit({ ...updateEntity(graph, updated), layout: { ...graph.layout,
                  [active.id]: { ...graph.layout[active.id], x: position.x - base.x, y: position.y - base.y } } });
              }} />{subnet.label}
            </label>)}
          </fieldset>}
          <div className="studio-actions">
            <button disabled={groupType(active)} onClick={duplicate}>Nhân bản</button>
            <button onClick={remove}>Xoá thành phần</button>
          </div>
        </fieldset>}
        {activeLink && <fieldset disabled={locked}>
          <label>Nhãn kết nối<input value={activeLink.label ?? ''} onChange={event => updateLink({ label: event.target.value })} /></label>
          <label>Kiểu kết nối<select value={activeLink.type} onChange={event => updateLink({ type: event.target.value, direction: 'forward' })}>
            {linkOptions.map(type => <option key={type}>{type}</option>)}
          </select></label>
          {activeLink.type === 'annotates' && <label>Hướng<select value={activeLink.direction} onChange={event => updateLink({
            direction: event.target.value === 'bidirectional' ? 'bidirectional' : 'forward',
          })}><option value="forward">Một chiều</option><option value="bidirectional">Hai chiều</option></select></label>}
          <button onClick={remove}>Xoá kết nối</button>
        </fieldset>}
        {!active && !activeLink && <p>Chọn thành phần hoặc kết nối.</p>}
        <details open={Boolean(linkTarget)}>
          <summary>Kết nối thành phần</summary>
          <fieldset disabled={locked}>
            <label>Nguồn<select aria-label="Nguồn" value={linkSource} onChange={e => { setLinkSource(e.target.value); setLinkType(''); }}><option value="">Chọn nguồn</option>
              {all.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            <label>Đích<select aria-label="Đích" value={linkTarget} onChange={e => { setLinkTarget(e.target.value); setLinkType(''); }}><option value="">Chọn đích</option>
              {all.filter(item => item.id !== linkSource).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            <label>Loại<select aria-label="Loại" value={compatibleLinks.includes(linkType) ? linkType : compatibleLinks[0] ?? ''} onChange={e => setLinkType(e.target.value)}>
              {compatibleLinks.map(type => <option key={type}>{type}</option>)}</select></label>
            <button disabled={!compatibleLinks.length} onClick={() => connect(linkSource, linkTarget,
              compatibleLinks.includes(linkType) ? linkType : compatibleLinks[0])}>Thêm kết nối</button>
          </fieldset>
        </details>
        <WorkloadPanel graph={graph} active={active?.kind === 'resource' ? active : undefined} resource={definition} commit={commit} />
        <details><summary>Ước tính chi phí</summary>
          <button disabled={runtime.dirty || runtime.locked || estimating} onClick={() => {
            setEstimating(true);
            void studioApi<CostResult>('/projects/' + project.id + '/cost-estimates', token, 'POST', {})
              .then(value => { setEstimate(value); setScenarios(undefined); }).catch(reason => setError(String(reason))).finally(() => setEstimating(false));
          }}>Tính chi phí</button>
          {estimating && <p role="status">Đang tính…</p>}
          {estimate && <div>
            <p>{estimate.status} · {estimate.status === 'unavailable' ? 'Chưa đủ dữ liệu' : 'USD ' + estimate.knownMonthlySubtotal}{runtime.dirty || runtime.revision !== estimate.revision ? ' · dữ liệu cũ' : ''}</p>
            {estimate.status !== 'unavailable' && <p>12 tháng · USD {estimate.annualProjection}</p>}
            <small>Snapshot giá {estimate.pricingSnapshotId.slice(0, 12)} · {estimate.coverage.priced} meter có giá / {estimate.coverage.missing} chưa xác định</small>
            <p>{estimate.scope}</p>
            <small>Ngày công bố cũ nhất {estimate.pricingPublicationOldest.slice(0,10)}{Date.now() - Date.parse(estimate.pricingPublicationOldest) > 48*3600_000 ? ' · giá cần kiểm tra độ mới' : ''}</small>
            <h4>Theo dịch vụ</h4><ul>{Object.entries(estimate.byService).map(([service,total]) => <li key={service}>{service} · USD {total}</li>)}</ul>
            <h4>Theo resource</h4><ul>{Object.entries(estimate.byResource).map(([resource,total]) => <li key={resource}><button onClick={() => setSelected(resource)}>{getEntity(graph,resource)?.label ?? resource} · USD {total}</button></li>)}</ul>
            <h4>Chi tiết giá</h4>{estimate.items.map(item => <details key={item.id}><summary>{item.meter} · USD {item.subtotal}</summary>
              <p>{item.quantity} {item.unit} · SKU {item.sku}</p><small>{item.effectiveDate}</small>
              <ul>{item.tiers.map(tier => <li key={tier.rateCode}>{tier.quantity} × USD {tier.rate} = {tier.subtotal}</li>)}</ul>
              <a href={item.source} target="_blank" rel="noreferrer">AWS Price List</a></details>)}
            <h4>Chưa xác định</h4><ul>{estimate.missing.map(item => <li key={item.id}><button onClick={() => { setSelected(item.resourceId); if (flow.getNode(item.resourceId)) void flow.fitView({nodes:[{id:item.resourceId}],duration:160}); }}>{item.meter} · {item.reason}</button></li>)}</ul>
            <p>Giả định: chỉ tăng application requests và tính lại usage derived. Usage khai báo trực tiếp và capacity giữ cố định; LCU chưa có công thức sẽ chưa xác định.</p>
            <button disabled={estimating || runtime.dirty || runtime.locked || runtime.revision !== estimate.revision} onClick={() => {
              setEstimating(true);
              void studioApi<ScenarioResult>('/projects/' + project.id + '/cost-estimates/scenarios',token,'POST',{pricingSnapshotId:estimate.pricingSnapshotId})
                .then(setScenarios).catch(reason => setError(String(reason))).finally(() => setEstimating(false));
            }}>So sánh 1× / 2× / 5×</button>
            {scenarios && <div><h4>Kịch bản{runtime.dirty || runtime.revision !== scenarios.revision ? ' · dữ liệu cũ' : ''}</h4>
              <ul>{scenarios.scenarios.map(item => <li key={item.trafficMultiplier}>{item.trafficMultiplier}× · USD {item.knownMonthlySubtotal} · {item.status} · Δ {item.knownMonthlyDelta === null ? 'Không cùng coverage' : 'USD ' + item.knownMonthlyDelta}{item.changes.length > 0 && <details><summary>Thay đổi usage</summary><ul>{item.changes.map(change => <li key={change.id}>{change.meter} · {change.baselineQuantity ?? 'Unknown'} → {change.scenarioQuantity ?? 'Unknown'}</li>)}</ul></details>}</li>)}</ul></div>}
          </div>}
        </details>
        <details open={runtime.status === 'invalid' ? true : undefined}><summary>Validation ({runtime.issues.length}){runtime.dirty ? ' · đang chỉnh' : ''}</summary>
          <ul className="studio-issues">{runtime.issues.map((issue, index) => <li key={index}>
            <button disabled={!issue.entityId} onClick={() => { setSelected(issue.entityId ?? null);
              if (issue.entityId && flow.getNode(issue.entityId)) void flow.fitView({ nodes: [{ id: issue.entityId }], duration: 160 }); }}>
              <strong>{issue.code}</strong><small>{issue.path}</small></button>
          </li>)}</ul>
        </details>
        <details><summary>Phiên bản ({history.length})</summary>
          <form onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget;
            const value = new FormData(form).get('name');
            if (typeof value === 'string' && value.trim()) void runtime.saveVersion(value.trim(), version => {
              setHistory(previous => [version, ...previous]); form.reset();
            });
          }}><input aria-label="Tên phiên bản Studio" name="name" required maxLength={120} placeholder="Tên phiên bản" />
          <button disabled={locked || runtime.status === 'conflict'}>Lưu phiên bản Studio</button></form>
          <ul>{history.map(version => <li key={version.id}>{version.name} · R{version.revision}
            <button disabled={locked || runtime.dirty || runtime.status === 'conflict'} onClick={() => {
              if (confirm('Khôi phục phiên bản thành draft mới?')) { setSelected(null); void runtime.restore(version); }
            }}>Khôi phục {version.name}</button></li>)}</ul>
        </details>
      </aside>
    </div>
  </main>;
}
