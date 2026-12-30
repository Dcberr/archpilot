'use client';

import { Select } from '../design-system/select';

import dynamic from 'next/dynamic';
import { ActionDialog, type DialogAction } from '../design-system/action-dialog';
import { Button } from '../design-system/components';
import { ThemeToggle } from '../design-system/theme';
import type { Template } from '@archpilot/model';
import type { Draft as StudioDraft } from '../studio/types';
import { useEffect, useRef, useState, type FormEvent } from 'react';

const ArchitectureStudio = dynamic(() => import('../studio/studio'), { ssr: false,
  loading: () => <main role="status">Đang mở Studio…</main> });

type Session = { profile: 'local-fast' } | { profile: 'local-integration'; oauthBase: string; clientId: string; redirectUri: string };
type Project = { id: string; name: string; region: string; updatedAt: string };
type Version = { id: string; name: string; revision: number };
type Draft = { revision: number; snapshot: unknown };

export default function Projects() {
  const [session, setSession] = useState<Session>();
  const [token, setToken] = useState('');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [template, setTemplate] = useState('');
  const [items, setItems] = useState<Project[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [project, setProject] = useState<Project>();
  const [draft, setDraft] = useState<Draft>();
  const [studio, setStudio] = useState(false);
  const [graph, setGraph] = useState('');
  const [versions, setVersions] = useState<Version[]>([]);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<DialogAction>();
  const [busy, setBusy] = useState(false);
  const transaction = useRef(false);
  const retry = useRef<{ path: string; method: string; payload: string; key: string } | undefined>(undefined);

  useEffect(() => {
    void (async () => {
      try {
        const config = await request('/session/config') as Session;
        setSession(config);
        const params = new URLSearchParams(location.search);
        if (!params.has('code') && !params.has('error')) return;
        const stored = sessionStorage.getItem('archpilot-pkce');
        sessionStorage.removeItem('archpilot-pkce');
        history.replaceState(null, '', '/projects');
        if (config.profile !== 'local-integration' || !stored) throw new Error('Phiên đăng nhập đã hết hạn.');
        const { state, verifier } = JSON.parse(stored);
        const code = params.get('code');
        if (!code || state !== params.get('state')) throw new Error('Phiên đăng nhập không hợp lệ.');
        const response = await fetch(config.oauthBase + '/oauth2/token', {
          method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier,
            client_id: config.clientId, redirect_uri: config.redirectUri }),
        });
        if (!response.ok) throw new Error('Không đổi được mã đăng nhập.');
        await connect((await response.json()).access_token);
      } catch (err) { setError(String(err)); }
    })();
    // Mount handles the initial auth callback. Tokens remain in this component's memory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect(accessToken: string) {
    await request('/me', accessToken);
    await refresh(accessToken, '');
    setTemplates((await request('/templates', accessToken)).items);
    setToken(accessToken);
  }

  async function signIn() {
    if (session?.profile !== 'local-integration') return;
    const verifier = Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, '0')).join('');
    const state = crypto.randomUUID();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...hash)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    sessionStorage.setItem('archpilot-pkce', JSON.stringify({ state, verifier }));
    location.assign(session.oauthBase + '/oauth2/authorize?' + new URLSearchParams({
      response_type: 'code', client_id: session.clientId, redirect_uri: session.redirectUri,
      scope: 'openid', state, code_challenge: challenge, code_challenge_method: 'S256',
    }));
  }

  async function refresh(accessToken = token, search = query, after?: string) {
    const params = new URLSearchParams({ q: search });
    if (after) params.set('after', after);
    const data = await request('/projects?' + params, accessToken);
    setItems(previous => after ? [...previous, ...data.items] : data.items);
    setProject(previous => previous ? data.items.find((item:Project) => item.id===previous.id) ?? previous : previous);
    setCursor(data.nextCursor);
  }

  async function open(value: Project) {
    const [current, history, latest] = await Promise.all([
      request('/projects/' + value.id + '/draft', token),
      request('/projects/' + value.id + '/versions', token),
      request('/projects/' + value.id, token),
    ]);
    setProject(latest);
    setDraft(current);
    setGraph(JSON.stringify(current.snapshot, null, 2));
    setVersions(history.items);
  }

  function run(action: () => Promise<unknown>) {
    if (transaction.current) return;
    transaction.current = true;
    setBusy(true);
    setError('');
    void action().catch(err => setError(err instanceof Error ? err.message : String(err))).finally(() => {
      transaction.current = false;
      setBusy(false);
    });
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    if (template) { body.templateId = template; body.templateVersion = templates.find(item => item.id === template)?.version ?? ''; }
    else delete body.templateId;
    run(async () => {
      const value = await request('/projects', token, 'POST', body);
      form.reset();
      await refresh();
      await open(value);
    });
  }

  async function changeDraft(path: string, method: string, body: unknown) {
    const payload = JSON.stringify(body);
    if (retry.current?.path !== path || retry.current.method !== method || retry.current.payload !== payload) {
      retry.current = { path, method, payload, key: crypto.randomUUID() };
    }
    const changed = await request(path, token, method, body, retry.current.key);
    retry.current = undefined;
    setDraft(changed);
    setGraph(JSON.stringify(changed.snapshot, null, 2));
    await refresh();
  }

  const base = project ? '/projects/' + project.id : '';
  if (studio && project && draft && token) return <ArchitectureStudio key={project.id} project={project}
    initial={draft as StudioDraft} versions={versions} token={token} onBack={() => {
      setStudio(false);
      run(async () => { await open(project); await refresh(); });
    }} />;
  return <main>
    <header><div><strong>ArchPilot</strong><h1>Project kiến trúc</h1></div>
      <div className="row"><ThemeToggle />
      {token && <button onClick={() => {
        setToken(''); setItems([]); setProject(undefined); setDraft(undefined); setGraph(''); setVersions([]);
        setQuery(''); setCursor(null); setError(''); retry.current = undefined;
        if (session?.profile === 'local-integration') {
          location.assign(session.oauthBase + '/logout?' + new URLSearchParams({
            client_id: session.clientId, logout_uri: new URL('/projects', session.redirectUri).href,
          }));
        }
      }} disabled={busy}>Đăng xuất</button>}
      </div>
    </header>
    {error && <p role="alert" className="error">{error}</p>}
    {!token && <section aria-label="Đăng nhập">
      {session?.profile === 'local-fast' && <div className="row">
        <button disabled={busy} onClick={() => run(() => connect('dev-alice'))}>Vào với Alice (local)</button>
        <button disabled={busy} onClick={() => run(() => connect('dev-bob'))}>Vào với Bob (local)</button>
      </div>}
      {session?.profile === 'local-integration' && <button disabled={busy} onClick={() => run(signIn)}>Đăng nhập qua Cognito local</button>}
    </section>}
    {token && <div className="columns">
      <section><h2>Project của bạn</h2>
        <form onSubmit={create} className="stack">
          <label>Tên project<input name="name" required maxLength={120} /></label>
          <label>AWS Region<Select name="region" defaultValue="ap-southeast-1">
            <option value="ap-southeast-1">Singapore</option><option value="us-east-1">N. Virginia</option>
          </Select></label>
          <label>Kiến trúc mẫu<Select value={template} onValueChange={next => setTemplate(next)}>
            <option value="">Project trống</option>
            {templates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select></label>
          {templates.filter(item => item.id === template).map(item => <div key={item.id} className="template-preview">
            <strong>{item.flow}</strong><p>Catalog {item.snapshot.catalogVersion} · v{item.version}</p>
            <ul>{item.assumptions.map(value => <li key={value}>{value}</li>)}</ul>
          </div>)}
          <Button variant="primary" disabled={busy}>Tạo project</Button>
        </form>
        <form className="row search" onSubmit={event => { event.preventDefault(); run(() => refresh()); }}>
          <input aria-label="Tìm project" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm theo tên" />
          <button disabled={busy}>Tìm</button>
        </form>
        {items.length === 0 && <p>Không có project phù hợp.</p>}
        <ul>{items.map(item => <li key={item.id}><button disabled={busy} onClick={() => run(() => open(item))}>
          {item.name} <small>{item.region}</small></button></li>)}</ul>
        {cursor && <button disabled={busy} onClick={() => run(() => refresh(token, query, cursor))}>Xem thêm</button>}
      </section>
      {project && draft && <section>
        <h2>{project.name}</h2>
        <Button variant="primary" disabled={busy || graph !== JSON.stringify(draft.snapshot, null, 2)} onClick={() => setStudio(true)}>Mở Architecture Studio</Button>
        <p>{project.region} · Revision {draft.revision}</p>
        <p><small>Cập nhật lần cuối <time dateTime={project.updatedAt}>{new Date(project.updatedAt).toLocaleString('vi-VN')}</time></small></p>
        <div className="row">
          <Button disabled={busy} onClick={() => setDialog({
            title:'Đổi tên project',confirmLabel:'Lưu tên',
            field:{label:'Tên project mới',defaultValue:project.name,maxLength:120},
            onConfirm:name => run(async () => { setProject(await request(base, token, 'PATCH', { name })); await refresh(); }),
          })}>Đổi tên</Button>
          <Button variant="danger" disabled={busy} onClick={() => setDialog({
            title:'Xoá project',description:'Xoá project ' + project.name + '?',confirmLabel:'Xoá project',danger:true,
            onConfirm:() => run(async () => {
              await request(base, token, 'DELETE'); setProject(undefined); setDraft(undefined); setGraph(''); await refresh();
            }),
          })}>Xoá</Button>
          <Button disabled={busy} onClick={() => {
            if (graph === JSON.stringify(draft.snapshot, null, 2)) run(() => open(project));
            else setDialog({title:'Tải lại bản nháp',description:'Các chỉnh sửa JSON chưa lưu sẽ bị bỏ.',
              confirmLabel:'Tải lại',danger:true,onConfirm:() => run(() => open(project))});
          }}>Tải lại draft</Button>
        </div>
        <label>Architecture JSON<textarea className="ap-code" value={graph} onChange={event => setGraph(event.target.value)} spellCheck={false} /></label>
        <button disabled={busy} onClick={() => run(() => changeDraft(base + '/draft', 'PUT', { expectedRevision: draft.revision, snapshot: JSON.parse(graph) }))}>Lưu draft</button>
        <h3>Phiên bản đã lưu</h3>
        <form className="row" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const name = new FormData(form).get('name');
          run(async () => {
            await request(base + '/versions', token, 'POST', { name, expectedRevision: draft.revision }, crypto.randomUUID());
            setVersions((await request(base + '/versions', token)).items); form.reset();
          });
        }}>
          <input name="name" aria-label="Tên phiên bản" placeholder="Tên phiên bản" required maxLength={120} />
          <button disabled={busy || graph !== JSON.stringify(draft.snapshot, null, 2)}>Lưu phiên bản</button>
        </form>
        <ul>{versions.map(version => <li key={version.id} className="row">
          <span>{version.name} · R{version.revision}</span>
          <Button disabled={busy} onClick={() => setDialog({
            title:'Khôi phục phiên bản',description:'Dùng ' + version.name + ' làm bản nháp mới.',confirmLabel:'Khôi phục',
            onConfirm:() => run(() => changeDraft(base + '/versions/' + version.id + '/restore', 'POST', { expectedRevision: draft.revision })),
          })}>Khôi phục</Button>
        </li>)}</ul>
      </section>}
    </div>}
    {dialog && <ActionDialog action={dialog} onDismiss={() => setDialog(undefined)} />}
  </main>;
}

async function request(path: string, token?: string, method = 'GET', body?: unknown, key?: string) {
  const headers = new Headers();
  if (token) headers.set('Authorization', 'Bearer ' + token);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (key) headers.set('Idempotency-Key', key);
  const response = await fetch('/api/v1' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  if (response.status === 204) return undefined;
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? 'Yêu cầu thất bại.');
  return data;
}
