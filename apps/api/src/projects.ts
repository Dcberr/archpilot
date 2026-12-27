import { BadRequestException, ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { blankSnapshot, digest, regions, snapshotHashes, templateCopy, validateGraph, type Region, type Snapshot } from '@archpilot/model';
import { catalogFor } from './data-releases.js';
import type { Pool, PoolClient } from 'pg';

export function text(value: unknown, field: string, max = 120) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > max) {
    throw new BadRequestException(field + ' must contain 1–' + max + ' characters.');
  }
  return value.trim();
}

function revision(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 2147483647) {
    throw new BadRequestException('expectedRevision must be a nonnegative integer.');
  }
  return value;
}

async function validatedSnapshot(db: PoolClient, input: unknown, region: Region): Promise<Snapshot> {
  const candidate = input as Snapshot | undefined;
  const catalog = typeof candidate?.catalogVersion === 'string' ? await catalogFor(db, candidate.catalogVersion) : undefined;
  const validation = validateGraph(input, catalog);
  if (!validation.valid) throw new UnprocessableEntityException({
    code: 'GRAPH_INVALID', message: 'Architecture has validation errors.', details: validation,
  });
  const snapshot = input as Snapshot;
  if (snapshot.region !== region) throw new UnprocessableEntityException({
    code: 'REGION_MISMATCH', message: 'Snapshot Region must match project Region.',
  });
  return snapshot;
}

type Project = { id: string; name: string; region: Region; updatedAt: Date; templateId: string | null; templateVersion: string | null };
const columns = 'id, name, region, updated_at AS "updatedAt", template_id AS "templateId", template_version AS "templateVersion"';
const draftColumns = 'd.revision, s.id AS "snapshotId", s.payload AS snapshot, s.content_hash AS "contentHash", s.semantic_hash AS "semanticHash", s.workload_hash AS "workloadHash"';

export class ProjectService {
  constructor(private readonly pool: Pool) {}

  private async transact<T>(operation: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const result = await operation(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }

  private async owned(db: PoolClient, owner: string, id: string, lock = false) {
    const { rows } = await db.query<Project>(
      'SELECT ' + columns + ' FROM projects WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL' + (lock ? ' FOR UPDATE' : ' FOR SHARE'),
      [owner, id],
    );
    if (!rows.length) throw new NotFoundException('Project not found.');
    return rows[0];
  }

  private async persist(db: PoolClient, id: string, snapshot: Snapshot) {
    const { contentHash, semanticHash, workloadHash } = snapshotHashes(snapshot);
    const created = await db.query<{ id: string }>(
      'INSERT INTO snapshots (project_id, payload, content_hash, semantic_hash, workload_hash) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (project_id, content_hash) DO NOTHING RETURNING id',
      [id, snapshot, contentHash, semanticHash, workloadHash],
    );
    if (created.rows[0]) return created.rows[0].id;
    const { rows } = await db.query<{ id: string }>('SELECT id FROM snapshots WHERE project_id=$1 AND content_hash=$2', [id, contentHash]);
    return rows[0].id;
  }

  async create(owner: string, input: Record<string, unknown>) {
    const name = text(input.name, 'name');
    const region = input.region as Region;
    if (!regions.includes(region)) throw new BadRequestException('Unsupported Region.');
    const template = input.templateId === undefined && input.templateVersion === undefined ? blankSnapshot(region)
      : templateCopy(input.templateId, input.templateVersion, region);
    if (!template) throw new BadRequestException('Unknown template or version.');
    return this.transact(async db => {
      template.catalogVersion = (await catalogFor(db)).version;
      await validatedSnapshot(db, template, region);
      const { rows } = await db.query<Project>(
        'INSERT INTO projects (owner_id, name, region,template_id,template_version) VALUES ($1,$2,$3,$4,$5) RETURNING ' + columns, [owner, name, region, input.templateId ?? null, input.templateVersion ?? null],
      );
      const project = rows[0];
      const snapshot = await this.persist(db, project.id, template);
      await db.query('INSERT INTO drafts (project_id, snapshot_id) VALUES ($1,$2)', [project.id, snapshot]);
      return project;
    });
  }

  async list(owner: string, search: unknown, after: unknown) {
    const query = search === undefined || search === '' ? '' : text(search, 'search');
    let cursor: [string, string] | undefined;
    if (after !== undefined) {
      try {
        if (typeof after !== 'string' || after.length > 200) throw new Error();
        cursor = JSON.parse(Buffer.from(after, 'base64url').toString());
        if (!Array.isArray(cursor) || cursor.length !== 2 ||
            typeof cursor[0] !== 'string' || !Number.isFinite(Date.parse(cursor[0])) ||
            !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cursor[1])) throw new Error();
      } catch {
        throw new BadRequestException('Invalid page cursor.');
      }
    }
    const { rows } = await this.pool.query<Project & { cursorTime: string }>(
      'SELECT ' + columns + ', updated_at::text AS "cursorTime" FROM projects WHERE owner_id=$1 AND deleted_at IS NULL ' +
      'AND strpos(lower(name), lower($2)) > 0 AND ($3::timestamptz IS NULL OR (updated_at,id)<($3::timestamptz,$4::uuid)) ' +
      'ORDER BY updated_at DESC,id DESC LIMIT 51', [owner, query, cursor?.[0], cursor?.[1]],
    );
    const last = rows[49];
    return {
      items: rows.slice(0, 50).map(({ cursorTime: _cursorTime, ...project }) => project),
      nextCursor: rows.length > 50 ? Buffer.from(JSON.stringify([last.cursorTime, last.id])).toString('base64url') : null,
    };
  }

  get(owner: string, id: string) {
    return this.transact(db => this.owned(db, owner, id));
  }

  rename(owner: string, id: string, name: unknown) {
    const value = text(name, 'name');
    return this.transact(async db => {
      await this.owned(db, owner, id, true);
      const { rows } = await db.query<Project>('UPDATE projects SET name=$2, updated_at=clock_timestamp() WHERE id=$1 RETURNING ' + columns, [id, value]);
      return rows[0];
    });
  }

  delete(owner: string, id: string) {
    return this.transact(async db => {
      await this.owned(db, owner, id, true);
      await db.query('UPDATE projects SET deleted_at=clock_timestamp() WHERE id=$1', [id]);
    });
  }

  private async readDraft(db: PoolClient, id: string) {
    const { rows } = await db.query(
      'SELECT ' + draftColumns + ' FROM drafts d JOIN snapshots s ON s.project_id=d.project_id AND s.id=d.snapshot_id WHERE d.project_id=$1', [id],
    );
    return { ...rows[0], validation: validateGraph(rows[0].snapshot, await catalogFor(db, rows[0].snapshot.catalogVersion)) };
  }

  draft(owner: string, id: string) {
    return this.transact(async db => {
      await this.owned(db, owner, id);
      return this.readDraft(db, id);
    });
  }

  private async mutate<T>(owner: string, id: string, key: string | undefined, input: unknown, action: (db: PoolClient, project: Project) => Promise<T>) {
    if (key !== undefined && !/^[a-zA-Z0-9_-]{1,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key.');
    return this.transact(async db => {
      const project = await this.owned(db, owner, id, true);
      const requestHash = key ? digest(input) : null;
      if (key) {
        const { rows } = await db.query<{ request_hash: string; response: T }>(
          'SELECT request_hash,response FROM mutation_receipts WHERE project_id=$1 AND key=$2', [id, key],
        );
        if (rows[0]) {
          if (rows[0].request_hash !== requestHash) throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT', message: 'The key was already used with a different request.',
          });
          return rows[0].response;
        }
      }
      const response = await action(db, project);
      if (key) await db.query('INSERT INTO mutation_receipts VALUES ($1,$2,$3,$4)', [id, key, requestHash, response]);
      return response;
    });
  }

  private async checkRevision(db: PoolClient, id: string, expected: number) {
    const { rows } = await db.query<{ revision: number; snapshot_id: string }>('SELECT revision,snapshot_id FROM drafts WHERE project_id=$1', [id]);
    if (rows[0].revision !== expected) throw new ConflictException({
      code: 'REVISION_CONFLICT', message: 'Draft has changed since the supplied revision.',
      details: { expectedRevision: expected, currentRevision: rows[0].revision },
    });
    return rows[0].snapshot_id;
  }

  private async advance(db: PoolClient, id: string, snapshotId: string, expected: number) {
    const result = await db.query(
      'UPDATE drafts SET snapshot_id=$2,revision=revision+1 WHERE project_id=$1 AND revision=$3',
      [id, snapshotId, expected],
    );
    if (!result.rowCount) await this.checkRevision(db, id, expected);
    await db.query('UPDATE projects SET updated_at=clock_timestamp() WHERE id=$1', [id]);
    return this.readDraft(db, id);
  }

  saveDraft(owner: string, id: string, key: string | undefined, input: Record<string, unknown>) {
    const expected = revision(input.expectedRevision);
    return this.mutate(owner, id, key, ['draft', input], async (db, project) => {
      await this.checkRevision(db, id, expected);
      const snapshot = await validatedSnapshot(db, input.snapshot, project.region);
      return this.advance(db, id, await this.persist(db, id, snapshot), expected);
    });
  }

  saveVersion(owner: string, id: string, key: string | undefined, input: Record<string, unknown>) {
    const expected = revision(input.expectedRevision);
    const name = text(input.name, 'name');
    return this.mutate(owner, id, key, ['version', input], async db => {
      const snapshotId = await this.checkRevision(db, id, expected);
      const { rows } = await db.query(
        'INSERT INTO versions(project_id,snapshot_id,name,revision) VALUES ($1,$2,$3,$4) RETURNING id, name, revision, snapshot_id AS "snapshotId", created_at AS "createdAt"',
        [id, snapshotId, name, expected],
      );
      return rows[0];
    });
  }

  versions(owner: string, id: string) {
    return this.transact(async db => {
      await this.owned(db, owner, id);
      const { rows } = await db.query(
        'SELECT id,name,revision,snapshot_id AS "snapshotId",created_at AS "createdAt" FROM versions WHERE project_id=$1 ORDER BY created_at DESC,id DESC', [id],
      );
      return { items: rows };
    });
  }

  private async readVersion(db: PoolClient, id: string, version: string) {
    const { rows } = await db.query(
      'SELECT v.id,v.name,v.revision,v.created_at AS "createdAt",s.id AS "snapshotId",s.payload AS snapshot FROM versions v JOIN snapshots s ON s.project_id=v.project_id AND s.id=v.snapshot_id WHERE v.project_id=$1 AND v.id=$2',
      [id, version],
    );
    if (!rows.length) throw new NotFoundException('Version not found.');
    return rows[0];
  }

  version(owner: string, id: string, version: string) {
    return this.transact(async db => {
      await this.owned(db, owner, id);
      return this.readVersion(db, id, version);
    });
  }

  restore(owner: string, id: string, version: string, key: string | undefined, input: Record<string, unknown>) {
    const expected = revision(input.expectedRevision);
    return this.mutate(owner, id, key, ['restore', version, input], async (db, project) => {
      await this.checkRevision(db, id, expected);
      const saved = await this.readVersion(db, id, version);
      await validatedSnapshot(db, saved.snapshot, project.region);
      return this.advance(db, id, saved.snapshotId, expected);
    });
  }
}
