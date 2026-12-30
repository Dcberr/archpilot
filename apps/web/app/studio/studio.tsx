'use client';

import { Select } from '../design-system/select';

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider,
  useNodesState, useReactFlow, type Connection, type Edge, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './studio.css';
import { ActionDialog, type DialogAction } from '../design-system/action-dialog';
import { useWorkspacePanels } from './workspace-panels';
import { Button, StatusBadge, type StatusTone } from '../design-system/components';
import { ResourceIcon } from '../design-system/resource-icon';
import { canvasMetrics } from '../design-system/canvas-metrics';
import { ThemeToggle, useTheme } from '../design-system/theme';
import { studioApi } from './api';
import { addEntity, compatibleParent, entities, getEntity, groupType, id, invalidateRelationCompleteness, parentOf, placeIn, relationOptions, removeEntity, updateEntity, world } from './graph';
import { CostPanel } from './cost-panel';
import { ReviewPanel } from './review-panel';
import { AgentPanel } from './agent-panel';
import { CompareDialog, ExportDialog } from './compare-panel';
import { ServiceGuideDialog, ServiceLibraryItem } from './service-library-item';
import { ValidationPanel } from './validation-panel';
import { WorkloadPanel } from './workload';
import { ConfigInspector } from './inspector';
import { useDraft } from './use-draft';
import type { CatalogResource, Draft, Entity, Graph, Link, Point, ServiceCatalog, Version } from './types';

type StudioProps = { project: { id: string; name: string }; initial: Draft; versions: Version[]; token: string; onBack: () => void };
type Tile = Node<{ label: string; type: string; icon: string; resourceType?: string; subnetType?: unknown; group: boolean }, 'tile'>;
const nodeTypes = { tile: TileView };
const canConnect = (connection: Connection | Edge) => Boolean(connection.source && connection.target && connection.source !== connection.target);
const statusTones: Record<string, StatusTone> = { saved:'success', dirty:'warning', saving:'info', conflict:'danger', failed:'danger', invalid:'warning' };
const statuses = { saved: 'Đã lưu', dirty: 'Chưa lưu', saving: 'Đang lưu', conflict: 'Xung đột phiên bản', failed: 'Lưu thất bại', invalid: 'Cần sửa dữ liệu' };

function TileView({ data }: NodeProps<Tile>) {
  return <div className={data.group ? 'studio-boundary' : 'studio-tile'}>
    <Handle type="target" position={Position.Left} />
    <ResourceIcon resourceType={data.resourceType} subnetType={data.subnetType} fallback={data.icon} />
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
      style: group ? { width: layout?.width ?? canvasMetrics.groupWidth, height: layout?.height ?? canvasMetrics.groupHeight } : { width: canvasMetrics.nodeWidth },
      data: { label: item.label, type: info?.name ?? item.kind, icon: info?.icon ?? 'EXT', resourceType: info?.type, subnetType: item.config?.SubnetType, group },
    };
  });
}

function toEdge(link: Link, selected: string | null): Edge {
  const marker = { type: MarkerType.ArrowClosed, color: 'var(--color-edge)'  };
  return {
    id: link.id, source: link.sourceId, target: link.targetId, label: link.label || link.type, markerEnd: marker,
    markerStart: link.direction === 'bidirectional' ? marker : undefined, selected: selected === link.id, zIndex: 3,
    style: { stroke: selected === link.id ? 'var(--color-edge-selected)' : 'var(--color-edge)', strokeDasharray: link.type === 'annotates' ? '5 4' : undefined },
    labelStyle: { fill: 'var(--color-edge-label)', fontSize: canvasMetrics.edgeLabelSize }, labelBgStyle: { fill: 'var(--color-edge-label-bg)', fillOpacity: 0.95 },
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
  const { theme } = useTheme();
  const panels = useWorkspacePanels();
  const [dialog, setDialog] = useState<DialogAction>();
  const [analysisDialog,setAnalysisDialog] = useState<'compare'|'export'>();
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
  const [history, setHistory] = useState(versions);
  const [error, setError] = useState('');
  const [linkSource, setLinkSource] = useState('');
  const [linkTarget, setLinkTarget] = useState('');
  const [linkType, setLinkType] = useState('');
  const [layoutBusy, setLayoutBusy] = useState(false);
  const [pricingSnapshotId,setPricingSnapshotId]=useState<string>();
  const active = getEntity(graph, selected);
  const activeLink = graph.edges.find(link => link.id === selected);
  const inspectorRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // React Flow 12 exposes a label for Controls but no role prop on its Panel.
    canvasRef.current?.querySelector('.react-flow__controls')?.setAttribute('role','group');
  }, []);

  function locateIssue(id: string, field?: string) {
    setSelected(id);
    const edge = flow.getEdge(id);
    const targets = edge ? [edge.source, edge.target] : [id];
    const positions = targets.filter(target => flow.getNode(target)).map(target => ({ id: target }));
    if (positions.length) void flow.fitView({ nodes: positions, duration: 160 });
    requestAnimationFrame(() => {
      const inspector = inspectorRef.current;
      const configField = field && inspector?.querySelector<HTMLElement>('[data-studio-config="' + CSS.escape(field) + '"]');
      const control = configField ? configField.querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled), button[role=combobox]:not(:disabled)') : null;
      (control ?? inspector?.querySelector<HTMLElement>('.studio-selection-title'))?.focus();
    });
  }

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
        ...(groupType(entity) ? { width: view?.measured?.width ?? canvasMetrics.groupWidth, height: view?.measured?.height ?? canvasMetrics.groupHeight } : {}),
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
    if (activeLink) commit(invalidateRelationCompleteness(graph,{ ...graph, edges: graph.edges.map(link => link.id === activeLink.id ? { ...link, ...changes } : link) }));
  }
  function connect(source: string, target: string, type: string) {
    const allowed = relationOptions(catalog, getEntity(graph, source), getEntity(graph, target));
    if (!allowed.includes(type)) { setError('Kết nối không phù hợp với catalog.'); return; }
    if (graph.edges.some(link => link.sourceId === source && link.targetId === target && link.type === type)) {
      setError('Kết nối này đã tồn tại.'); return;
    }
    const value: Link = { id: id(), sourceId: source, targetId: target, type, direction: 'forward' };
    commit(invalidateRelationCompleteness(graph,{ ...graph, edges: [...graph.edges, value] }));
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
    if (!selected || locked) return;
    const target = active?.label || activeLink?.label || activeLink?.type || selected;
    setDialog({ title: activeLink ? 'Xoá kết nối' : 'Xoá thành phần',
      description: active && groupType(active)
        ? 'Xoá nhóm ' + target + ' và các nhóm con. Resource được giữ lại và cập nhật phạm vi.'
        : 'Xoá ' + target + ' khỏi bản nháp kiến trúc.',
      confirmLabel: 'Xoá', danger: true, onConfirm: () => {
        const current = runtime.currentGraph();
        commit(invalidateRelationCompleteness(current,removeEntity(current,selected)));
        setSelected(null);
      } });
  }
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || dialog || target.closest('input,textarea,select,button,[contenteditable=true],[role=separator]')) return;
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
      <div><button disabled={locked || runtime.status === 'saving'} onClick={() => {
        if (!runtime.dirty) onBack();
        else setDialog({title:'Rời Architecture Studio',description:'Các chỉnh sửa chưa lưu trong bản nháp sẽ bị bỏ.',confirmLabel:'Rời Studio',danger:true,onConfirm:onBack});
      }}>← Projects</button>
        <div><h1>{project.name}</h1><span>{graph.region} · R{runtime.revision}</span></div></div>
      <div className="studio-actions">
        <button disabled={!runtime.canUndo || locked} onClick={() => runtime.travel('undo')}>Hoàn tác</button>
        <button disabled={!runtime.canRedo || locked} onClick={() => runtime.travel('redo')}>Làm lại</button>
        <button disabled={layoutBusy || locked} onClick={() => void autoLayout()}>Tự bố trí</button>
        <Button variant="primary" disabled={!runtime.dirty || locked || runtime.status === 'conflict'} onClick={() => void runtime.flush()}>Lưu ngay</Button>
        <Button disabled={runtime.dirty||locked||history.length===0} onClick={()=>setAnalysisDialog('compare')}>So sánh</Button>
        <Button disabled={runtime.dirty||locked} onClick={()=>setAnalysisDialog('export')}>Xuất</Button>
        <ThemeToggle />
        <StatusBadge tone={statusTones[runtime.status]} live className="studio-status">{statuses[runtime.status]}</StatusBadge>
      </div>
    </header>
    {runtime.status === 'invalid' ? <p className="studio-alert" role="alert">
      {runtime.dirty ? 'Bản nháp chưa lưu được. ' : 'Thao tác chưa hoàn tất. '}<a href="#studio-validation">Xem kết quả kiểm tra kiến trúc</a>
    </p> : (error || runtime.message) && <p className="studio-alert" role="alert">{error || runtime.message}</p>}
    {runtime.status === 'conflict' && <div className="studio-alert studio-actions">
      <span>Server có revision mới. Bản chỉnh sửa của bạn vẫn ở canvas.</span>
      <button onClick={exportLocal}>Tải bản local</button>
      <button disabled={locked} onClick={() => setDialog({title:'Mở bản server',description:'Bỏ chỉnh sửa local và tải bản nháp mới nhất từ server.',confirmLabel:'Mở bản server',danger:true,onConfirm:() => void runtime.resolve(false)})}>Mở bản server</button>
      <button disabled={locked} onClick={() => setDialog({title:'Lưu đè bằng bản local',description:'Thay nội dung bản nháp mới nhất trên server bằng bản local.',confirmLabel:'Lưu đè',danger:true,onConfirm:() => void runtime.resolve(true)})}>Lưu đè bằng bản local</button>
    </div>}
    <div className="studio-grid" data-library-collapsed={panels.collapsed} style={panels.style}>
      <aside className="studio-panel studio-library" aria-labelledby="studio-library-title">
        <div className="studio-panel-header">
          <h2 id="studio-library-title" className={panels.collapsed ? 'ap-sr-only' : undefined}>Danh mục AWS</h2>
          <Button type="button" variant="ghost" className="ap-icon-button" aria-controls="studio-library-content"
            aria-expanded={!panels.collapsed} aria-label={panels.collapsed ? 'Mở danh mục AWS' : 'Thu gọn danh mục AWS'}
            title={panels.collapsed ? 'Mở danh mục AWS' : 'Thu gọn danh mục AWS'}
            onClick={panels.toggleLibrary}><span aria-hidden="true">{panels.collapsed ? '›' : '‹'}</span></Button>
        </div>
        <div id="studio-library-content" className="studio-library-content" hidden={panels.collapsed}>
          <input aria-label="Tìm dịch vụ AWS" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm dịch vụ…" />
          <Select aria-label="Nhóm dịch vụ" value={category} onValueChange={next => setCategory(next)}>
            <option value="">Tất cả nhóm</option>{[...new Set(catalog.families.map(item => item.category))].map(item => <option key={item}>{item}</option>)}
          </Select>
          <div className="studio-palette">
            {visible.map(item => <ServiceLibraryItem key={item.type} resource={item} locked={locked}
              useCase={catalog.families.find(family => family.id === item.familyId)?.useCase} onOpen={() => setDetail(item)} />)}
            {!visible.length && <p>Không tìm thấy dịch vụ.</p>}
          </div>
        </div>
      </aside>
      <section ref={canvasRef} className="studio-canvas" aria-label="Canvas kiến trúc" onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }} onDrop={drop}>
        <div className="studio-counter">{graph.nodes.length} resource · {graph.groups.length} nhóm · {graph.edges.length} kết nối</div>
        <ReactFlow nodes={nodes} edges={renderedEdges} nodeTypes={nodeTypes} onNodesChange={changeNodes}
        onNodeClick={(_, item) => setSelected(item.id)} onEdgeClick={(_, edge) => setSelected(edge.id)}
        onPaneClick={() => { setSelected(null); setError(''); }}
        onConnect={connectFlow} isValidConnection={canConnect}
        nodesDraggable={!locked} nodesConnectable={!locked} deleteKeyCode={null}
        elevateNodesOnSelect={false} panOnScroll zoomOnScroll={false} minZoom={0.06} maxZoom={2} fitView colorMode={theme}>
          <Background color="var(--color-canvas-grid)" gap={canvasMetrics.gridGap} /><Controls aria-label="Điều khiển sơ đồ" /><MiniMap zoomable pannable nodeColor="var(--color-minimap-node)" />
        </ReactFlow>
      </section>
      {panels.separator}
      <aside id="studio-inspector" ref={inspectorRef} className="studio-panel studio-inspector" aria-labelledby="studio-inspector-title">
        <div className="studio-panel-header studio-inspector-header">
          <h2 id="studio-inspector-title">Inspector</h2>
          <p className="studio-subtitle">{active || activeLink ? 'Cấu hình thành phần đang chọn' : 'Chọn thành phần hoặc kết nối trên canvas để xem thuộc tính.'}</p>
        </div>
        {active && <div className="studio-selection">
          <h3 className="studio-selection-title" tabIndex={-1}>{active.label || definition?.name || 'Thành phần chưa đặt tên'}</h3>
          {definition && active.label !== definition.name && <p className="studio-subtitle">{definition.name}</p>}
          <fieldset disabled={locked}>
          <ConfigInspector entity={active} resource={definition} options={catalog.options?.filter(item => item.resourceType === active.resourceType && (item.region === graph.region || item.region === 'global'))} onChange={next => commit(updateEntity(graph, next))} />
          {definition && (definition.placement !== 'none' || active.kind === 'az' || active.kind === 'subnet') && <label>Nhóm triển khai
            <Select aria-label="Nhóm triển khai" value={parentOf(active) ?? ''} onValueChange={next => reparent(next)}>
              {!groupType(active) && <option value="">Canvas gốc</option>}
              {graph.groups.filter(item => item.id !== active.id && compatibleParent(graph, definition, item)).map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
            </Select></label>}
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
          </fieldset>
        </div>}
        {activeLink && <div className="studio-selection">
          <h3 className="studio-selection-title" tabIndex={-1}>{activeLink.label || 'Kết nối đang chọn'}</h3>
          <fieldset disabled={locked}>
          <label>Nhãn kết nối<input value={activeLink.label ?? ''} onChange={event => updateLink({ label: event.target.value })} /></label>
          <label>Kiểu kết nối<Select value={activeLink.type} onValueChange={next => updateLink({ type: next, direction: 'forward' })}>
            {linkOptions.map(type => <option key={type}>{type}</option>)}
          </Select></label>
          {activeLink.type === 'annotates' && <label>Hướng<Select value={activeLink.direction} onValueChange={next => updateLink({
            direction: next === 'bidirectional' ? 'bidirectional' : 'forward',
          })}><option value="forward">Một chiều</option><option value="bidirectional">Hai chiều</option></Select></label>}
          <button onClick={remove}>Xoá kết nối</button>
          </fieldset>
        </div>}
        <details open={Boolean(linkTarget)}>
          <summary><span className="studio-section-title">Kết nối thành phần</span></summary>
          <fieldset className="studio-section-content" disabled={locked}>
            <label>Nguồn<Select aria-label="Nguồn" value={linkSource} onValueChange={next => { setLinkSource(next); setLinkType(''); }}><option value="">Chọn nguồn</option>
              {all.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</Select></label>
            <label>Đích<Select aria-label="Đích" value={linkTarget} onValueChange={next => { setLinkTarget(next); setLinkType(''); }}><option value="">Chọn đích</option>
              {all.filter(item => item.id !== linkSource).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</Select></label>
            <label>Loại<Select aria-label="Loại" value={compatibleLinks.includes(linkType) ? linkType : compatibleLinks[0] ?? ''} onValueChange={next => setLinkType(next)}>
              {compatibleLinks.map(type => <option key={type}>{type}</option>)}</Select></label>
            <button disabled={!compatibleLinks.length} onClick={() => connect(linkSource, linkTarget,
              compatibleLinks.includes(linkType) ? linkType : compatibleLinks[0])}>Thêm kết nối</button>
          </fieldset>
        </details>
        <WorkloadPanel graph={graph} active={active?.kind === 'resource' ? active : undefined} resource={definition} commit={commit} locked={locked} />
        <CostPanel projectId={project.id} token={token} revision={runtime.revision} dirty={runtime.dirty}
          locked={runtime.locked} resourceName={id => getEntity(graph, id)?.label ?? id}
          onSelect={(id, focus) => {
            setSelected(id);
            if (focus && flow.getNode(id)) void flow.fitView({ nodes: [{ id }], duration: 160 });
          }} onError={setError} onPricing={setPricingSnapshotId} />
        <AgentPanel projectId={project.id} token={token} revision={runtime.revision} disabled={runtime.dirty||locked} selectedId={active?.id} selectedLabel={active?.label} onApply={runtime.applyProposal} onRefresh={runtime.refreshForProposal} />
        <ReviewPanel graph={graph} projectId={project.id} token={token} revision={runtime.revision} disabled={runtime.dirty||locked} onLocate={locateIssue} onError={setError} pricingSnapshotId={pricingSnapshotId} onPricing={setPricingSnapshotId} />
        <ValidationPanel graph={graph} catalog={catalog} issues={runtime.issues} blocked={runtime.status === 'invalid'}
          updating={runtime.status === 'dirty' || runtime.status === 'saving'} onLocate={locateIssue} />
        <details><summary><span className="studio-section-title">Phiên bản ({history.length})</span></summary>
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
              setDialog({title:'Khôi phục phiên bản',description:'Dùng ' + version.name + ' làm bản nháp mới.',confirmLabel:'Khôi phục',onConfirm:() => { setSelected(null); void runtime.restore(version); }});
            }}>Khôi phục {version.name}</button></li>)}</ul>
        </details>
      </aside>
    </div>
    {detail && <ServiceGuideDialog resource={detail} region={graph.region} locked={locked}
      useCase={catalog.families.find(family => family.id === detail.familyId)?.useCase}
      onDismiss={() => setDetail(undefined)} onAdd={() => add(detail)} />}
    {analysisDialog==='compare'&&<CompareDialog projectId={project.id} token={token} versions={history} revision={runtime.revision} onDismiss={()=>setAnalysisDialog(undefined)} />}
    {analysisDialog==='export'&&<ExportDialog projectId={project.id} token={token} versions={history} revision={runtime.revision} onDismiss={()=>setAnalysisDialog(undefined)} />}
    {dialog && <ActionDialog action={dialog} onDismiss={() => setDialog(undefined)} />}
  </main>;
}
