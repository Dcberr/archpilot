import { useEffect, useRef, useState } from 'react';
import { ApiError, studioApi } from './api';
import type { Draft, Graph, Issue, Version } from './types';

export function useDraft(projectId: string, token: string, initial: Draft) {
  const path = '/projects/' + projectId;
  const initialState = { graph: initial.snapshot, revision: initial.revision, dirty: false };
  const current = useRef(initialState);
  const [state, setState] = useState(initialState);
  const [status, setStatus] = useState<'saved' | 'dirty' | 'saving' | 'invalid' | 'failed' | 'conflict'>('saved');
  const [issues, setIssues] = useState<Issue[]>(initial.validation?.issues ?? []);
  const [message, setMessage] = useState('');
  const [locked, setLocked] = useState(false);
  const lock = useRef(false);
  const conflict = useRef(false);
  const pending = useRef<{ graph: Graph; revision: number; key: string } | null>(null);
  const flight = useRef<Promise<boolean> | null>(null);
  const history = useRef<{ undo: Graph[]; redo: Graph[] }>({ undo: [], redo: [] });

  function publish(next: typeof initialState) {
    current.current = next;
    setState(next);
  }
  function edit(graph: Graph) {
    publish({ ...current.current, graph, dirty: true });
    if (!conflict.current) setStatus('dirty');
  }
  function commit(graph: Graph) {
    if (lock.current || graph === current.current.graph) return;
    history.current = { undo: [...history.current.undo.slice(-49), current.current.graph], redo: [] };
    edit(graph);
  }
  function travel(direction: 'undo' | 'redo') {
    if (lock.current) return;
    const graph = history.current[direction].pop();
    if (graph) {
      history.current[direction === 'undo' ? 'redo' : 'undo'].push(current.current.graph);
      edit(graph);
    }
  }

  function flush(): Promise<boolean> {
    if (flight.current) return flight.current;
    if (conflict.current) return Promise.resolve(false);
    if (!current.current.dirty && !pending.current) return Promise.resolve(true);
    const candidate = pending.current ?? { graph: current.current.graph, revision: current.current.revision, key: crypto.randomUUID() };
    pending.current = candidate;
    setStatus('saving');
    setMessage('');
    flight.current = (async () => {
      try {
        const draft = await studioApi<Draft>(path + '/draft', token, 'PUT',
          { expectedRevision: candidate.revision, snapshot: candidate.graph }, candidate.key);
        pending.current = null;
        const dirty = current.current.graph !== candidate.graph;
        publish({ ...current.current, revision: draft.revision, dirty });
        setIssues(draft.validation?.issues ?? []);
        setStatus(dirty ? 'dirty' : 'saved');
        return !dirty;
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.status < 500) pending.current = null;
          if (error.status === 409) {
            conflict.current = true;
            setStatus('conflict');
          } else if (error.status === 422) {
            const validation = error.result.details as { issues?: Issue[] } | undefined;
            setIssues(validation?.issues ?? []);
            setStatus(current.current.graph === candidate.graph ? 'invalid' : 'dirty');
          } else setStatus('failed');
        } else setStatus('failed');
        setMessage(error instanceof Error ? error.message : String(error));
        return false;
      } finally {
        flight.current = null;
      }
    })();
    return flight.current;
  }
  useEffect(() => {
    if (status !== 'dirty' || locked) return;
    const timer = setTimeout(() => { void flush(); }, 650);
    return () => clearTimeout(timer);
    // Each graph edit restarts the debounce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.graph, status, locked]);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (current.current.dirty) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, []);

  function adopt(draft: Draft) {
    pending.current = null;
    conflict.current = false;
    history.current = { undo: [], redo: [] };
    publish({ graph: draft.snapshot, revision: draft.revision, dirty: false });
    setIssues(draft.validation?.issues ?? []);
    setStatus('saved');
    setMessage('');
  }
  async function exclusive(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setLocked(true);
    try { await action(); } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        conflict.current = true; setStatus('conflict');
      }
      if (error instanceof ApiError && error.status === 422) {
        setIssues((error.result.details as { issues?: Issue[] } | undefined)?.issues ?? []);
        setStatus('invalid');
      }
      setMessage(error instanceof Error ? error.message : String(error));
    }
    finally { lock.current = false; setLocked(false); }
  }
  async function saveVersion(name: string, onSave: (version: Version) => void) {
    await exclusive(async () => {
      await flush();
      if (current.current.dirty && !conflict.current && !pending.current && current.current.revision !== state.revision) await flush();
      if (current.current.dirty || conflict.current) return;
      const result = await studioApi<Version>(path + '/versions', token, 'POST',
        { name, expectedRevision: current.current.revision }, crypto.randomUUID());
      onSave(result);
    });
  }
  async function restore(version: Version) {
    await exclusive(async () => {
      if (flight.current) await flight.current;
      if (current.current.dirty || conflict.current) return;
      const result = await studioApi<Draft>(path + '/versions/' + version.id + '/restore', token, 'POST',
        { expectedRevision: current.current.revision }, crypto.randomUUID());
      adopt(result);
    });
  }
  async function applyProposal(proposalId: string, expectedRevision: number, key: string) {
    if (lock.current || flight.current || current.current.dirty || conflict.current || current.current.revision !== expectedRevision)
      throw new Error('Bản nháp đã thay đổi. Hãy lưu và tạo đề xuất mới.');
    lock.current = true;
    setLocked(true);
    try {
      const base = current.current.graph;
      const result = await studioApi<{draft:Draft}>(path + '/proposals/' + proposalId + '/apply', token, 'POST', {expectedRevision}, key);
      adopt(result.draft);
      history.current.undo.push(base);
    } finally {
      lock.current = false;
      setLocked(false);
    }
  }
  async function refreshForProposal() {
    if (lock.current || flight.current || current.current.dirty) throw new Error('Hãy lưu bản nháp trước khi tạo lại đề xuất.');
    lock.current = true;
    setLocked(true);
    try {
      const draft = await studioApi<Draft>(path + '/draft', token);
      if (draft.revision !== current.current.revision) adopt(draft);
    } finally {
      lock.current = false;
      setLocked(false);
    }
  }
  async function resolve(overwrite: boolean) {
    await exclusive(async () => {
      const draft = await studioApi<Draft>(path + '/draft', token);
      if (!overwrite) adopt(draft);
      else {
        pending.current = null;
        conflict.current = false;
        publish({ ...current.current, revision: draft.revision, dirty: true });
        setStatus('dirty');
        await flush();
      }
    });
  }
  return {
    ...state, status, issues, message, locked, commit, travel, flush, saveVersion, restore, resolve, applyProposal, refreshForProposal,
    currentGraph: () => current.current.graph,
    canUndo: history.current.undo.length > 0, canRedo: history.current.redo.length > 0,
  };
}
