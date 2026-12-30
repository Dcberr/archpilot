import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  ArgumentsHost, BadRequestException, Body, Catch, ConflictException, Controller, Delete, Get, Headers, HttpCode, UnprocessableEntityException,
  HttpException, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, ServiceUnavailableException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json, type Request, type Response, type NextFunction } from 'express';
import { Pool } from 'pg';
import { identity } from './auth.js';
import { loadConfig } from './config.js';
import { ProjectService } from './projects.js';
import { AgentService } from './agent/service.js';
import { setTimeout as delay } from 'node:timers/promises';
import { listTemplates, estimateFoundation, estimateScenarios, digest, validateGraph, lookupPrice, regions, snapshotHashes, reviewArchitecture, ruleDefinitions, ruleSetVersion, ruleManifest, compareArchitecture, type Region, type Snapshot } from '@archpilot/model';
import { catalogFor, catalogEvidence, pricingFor } from './data-releases.js';

const config = loadConfig();
const pool = new Pool({ connectionString: config.databaseUrl, max: 10, connectionTimeoutMillis: 3000 });
const act = identity(config, pool);
const projects = new ProjectService(pool);
const agent = new AgentService(pool);

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('JSON object required.');
  return input as Record<string, unknown>;
}

@Catch()
class Errors {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const body = error instanceof HttpException ? error.getResponse() : undefined;
    const details = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    if (status === 500) console.error('Unhandled API error', response.getHeader('X-Request-Id'), error instanceof Error ? error.name : '');
    response.status(status).json({
      code: details.code ?? ('HTTP_' + status),
      message: details.message ?? (typeof body === 'string' ? body : 'Internal server error.'),
      ...(details.details ? { details: details.details } : {}),
      requestId: response.getHeader('X-Request-Id'),
    });
  }
}

@Controller()
class HealthController {
  @Get('health/live')
  live() { return { status: 'ok' }; }

  @Get('health/ready')
  async ready() {
    try {
      const ready = await pool.query("SELECT '[1]'::vector FROM schema_migrations WHERE name='008-change-proposals.sql'");
      if (!ready.rowCount) throw new Error('Schema migration required.');
      return { status: 'ok', profile: config.profile };
    } catch {
      throw new ServiceUnavailableException('Database not ready.');
    }
  }
}

@Controller('api/v1')
class ProjectController {
  @Get('session/config')
  sessionConfig() {
    if (config.profile === 'local-fast') return { profile: config.profile };
    return { profile: config.profile, oauthBase: config.oauthBase, clientId: config.clientId, redirectUri: config.appOrigin + '/auth/callback' };
  }

  @Get('me')
  async me(@Headers('authorization') auth: string) {
    return { id: await act(auth) };
  }

  @Get('templates')
  async templates(@Headers('authorization') auth: string) {
    await act(auth);
    return { items: listTemplates() };
  }

  @Post('projects/:id/proposals/preview')
  @HttpCode(200)
  async previewProposal(@Headers('authorization') auth:string,@Param('id',ParseUUIDPipe) id:string,@Body() body:unknown) {
    const input=object(body);
    const runId=await new ParseUUIDPipe().transform(String(input.runId),{type:'body'});
    if(typeof input.artifactId!=='string'||! /^[a-f0-9]{64}$/.test(input.artifactId)) throw new BadRequestException('Invalid artifact ID.');
    return projects.proposalPreview(await act(auth),id,runId,input.artifactId);
  }

  @Get('projects/:id/proposals/:proposal')
  async proposal(@Headers('authorization') auth:string,@Param('id',ParseUUIDPipe) id:string,@Param('proposal',ParseUUIDPipe) proposal:string) {
    return projects.proposal(await act(auth),id,proposal);
  }

  @Post('projects/:id/proposals/:proposal/:decision')
  @HttpCode(200)
  async decideProposal(@Headers('authorization') auth:string,@Param('id',ParseUUIDPipe) id:string,@Param('proposal',ParseUUIDPipe) proposal:string,@Param('decision') decision:string,@Headers('idempotency-key') key:string,@Body() body:unknown) {
    if(decision!=='apply'&&decision!=='reject') throw new BadRequestException('Invalid decision.');
    return projects.decideProposal(await act(auth),id,proposal,decision,key,object(body));
  }

  @Get('projects/:id/estimate-foundation')
  async estimate(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string, @Query('pricingSnapshotId') pricingSnapshotId?: string) {
    const draft = await projects.draft(await act(auth), id);
    const catalog = await catalogFor(pool, draft.snapshot.catalogVersion);
    if (!validateGraph(draft.snapshot, catalog).valid) throw new BadRequestException('Invalid architecture');
    const pricing = await pricingFor(pool, pricingSnapshotId);
    const oldestPublication = Math.min(...pricing.prices.map(price => Date.parse(price.publicationDate)));
    return { revision: draft.revision, catalogVersion: catalog.version, pricingSnapshotId: pricing.id,
      pricingPublishedAt: pricing.publishedAt, pricingSource: pricing.source,
      pricingPublicationOldest: new Date(oldestPublication).toISOString(),
      pricingFreshness: Date.now() - oldestPublication > 48 * 3600_000 ? 'publication-older-than-48h' : 'recent-publication',
      ...estimateFoundation(draft.snapshot as Snapshot, pricing.prices) };
  }

  private async costRun(owner: string, id: string, input: Record<string, unknown>, scenarios: boolean) {
    if (input.pricingSnapshotId !== undefined && typeof input.pricingSnapshotId !== 'string') throw new BadRequestException('Invalid pricing snapshot');
    const draft = await this.analysisSnapshot(owner,id,input);
    const catalog = await catalogFor(pool,draft.snapshot.catalogVersion);
    if (!validateGraph(draft.snapshot,catalog).valid) throw new BadRequestException('Invalid architecture');
    const pricing = await pricingFor(pool,input.pricingSnapshotId as string | undefined);
    const calculation = { region:draft.snapshot.region, semanticHash:draft.semanticHash, workloadHash:draft.workloadHash,
      catalogVersion:catalog.version, pricingSnapshotId:pricing.id, calculatorVersion:'sprint5-v1', mappingVersion:'sprint5-v1',
      currency:'USD', monthHours:'730', scenario:scenarios ? 'traffic-1-2-5' : 'baseline' };
    const context = { ...calculation, calculationHash:digest(calculation),snapshotId:draft.snapshotId,revision:draft.revision };
    const estimateId = digest(context);
    const cached = (await pool.query('SELECT result FROM cost_estimates WHERE project_id=$1 AND id=$2',[id,estimateId])).rows[0];
    if (cached) return cached.result;
    const oldestPublication = Math.min(...pricing.prices.map(price => Date.parse(price.publicationDate)));
    const previous = (await pool.query("SELECT result FROM cost_estimates WHERE project_id=$1 AND context->>'calculationHash'=$2 LIMIT 1",[id,context.calculationHash])).rows[0];
    const calculated = previous?.result ?? (scenarios ? { scenarios:estimateScenarios(draft.snapshot as Snapshot,pricing.prices) }
      : estimateFoundation(draft.snapshot as Snapshot,pricing.prices));
    const result = { ...calculated,id:estimateId, ...context, createdAt:new Date().toISOString(), calculationCacheHit:Boolean(previous),
      pricingPublicationOldest:new Date(oldestPublication).toISOString(),pricingSource:pricing.source };
    // Preserve a bundled price capture referenced by an estimate even before a release is published.
    if (pricing.source === 'bundled-capture') await pool.query("INSERT INTO data_releases(kind,id,payload) VALUES ('pricing',$1,$2) ON CONFLICT DO NOTHING",[pricing.id,JSON.stringify(pricing.prices)]);
    const inserted = await pool.query('INSERT INTO cost_estimates(project_id,id,snapshot_id,context,result) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING result',
      [id,estimateId,draft.snapshotId,JSON.stringify(context),JSON.stringify(result)]);
    return inserted.rows[0]?.result ?? (await pool.query('SELECT result FROM cost_estimates WHERE project_id=$1 AND id=$2',[id,estimateId])).rows[0].result;
  }

  private async analysisSnapshot(owner: string, id: string, input: Record<string, unknown>) {
    if (input.versionId !== undefined) {
      if (typeof input.versionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.versionId)) throw new BadRequestException('Invalid version ID.');
      const saved = await projects.version(owner,id,input.versionId);
      return { ...saved,...snapshotHashes(saved.snapshot as Snapshot) };
    }
    const draft = await projects.draft(owner,id);
    if (input.expectedRevision !== undefined && input.expectedRevision !== draft.revision) throw new ConflictException('Draft revision changed.');
    return draft;
  }

  private async reviewRun(owner: string, id: string, input: Record<string, unknown>) {
    const draft = await this.analysisSnapshot(owner,id,input);
    const graph = draft.snapshot as Snapshot;
    const catalog = await catalogFor(pool,graph.catalogVersion);
    const validation = validateGraph(graph,catalog);
    if (!validation.valid) throw new UnprocessableEntityException({code:'INVALID_ARCHITECTURE',details:validation});
    if (input.ruleSetVersion !== undefined && input.ruleSetVersion !== ruleSetVersion) throw new BadRequestException('Unsupported ruleset.');
    const manifest = (await pool.query('SELECT checksum FROM ruleset_versions WHERE id=$1',[ruleSetVersion])).rows[0];
    if (manifest && manifest.checksum !== digest(ruleManifest)) throw new ServiceUnavailableException('Ruleset publication does not match this engine.');
    let estimate;
    if (input.estimateId !== undefined) {
      if (typeof input.estimateId !== 'string') throw new BadRequestException('Invalid estimate ID.');
      estimate = (await pool.query('SELECT result FROM cost_estimates WHERE project_id=$1 AND id=$2',[id,input.estimateId])).rows[0]?.result;
      if (!estimate) throw new NotFoundException('Cost estimate not found.');
      if (estimate.semanticHash !== draft.semanticHash || estimate.catalogVersion !== graph.catalogVersion || estimate.scenario !== 'baseline') throw new ConflictException('Estimate is incompatible with the selected snapshot.');
    }
    const context = {snapshotId:draft.snapshotId,revision:draft.revision,semanticHash:draft.semanticHash,catalogVersion:graph.catalogVersion,ruleSetVersion,estimateId:estimate?.id??null,pricingSnapshotId:estimate?.pricingSnapshotId??null};
    const reviewId = digest(context);
    const cached = (await pool.query('SELECT result FROM architecture_reviews WHERE project_id=$1 AND id=$2',[id,reviewId])).rows[0];
    if (cached) return cached.result;
    const result = {...reviewArchitecture(graph,estimate),...context,id:reviewId,createdAt:new Date().toISOString()};
    const inserted = await pool.query('INSERT INTO architecture_reviews(project_id,id,snapshot_id,context,result) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING result',[id,reviewId,draft.snapshotId,JSON.stringify(context),JSON.stringify(result)]);
    return inserted.rows[0]?.result ?? (await pool.query('SELECT result FROM architecture_reviews WHERE project_id=$1 AND id=$2',[id,reviewId])).rows[0].result;
  }

  @Post('projects/:id/reviews')
  async review(@Headers('authorization') auth: string, @Param('id',ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = object(body);
    if (input.versionId === undefined && !Number.isInteger(input.expectedRevision)) throw new BadRequestException('Expected revision is required.');
    return this.reviewRun(await act(auth),id,input);
  }

  @Get('projects/:id/reviews')
  async latestReview(@Headers('authorization') auth: string, @Param('id',ParseUUIDPipe) id: string) {
    const draft = await projects.draft(await act(auth),id);
    const row = (await pool.query('SELECT result FROM architecture_reviews WHERE project_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[id])).rows[0];
    if (!row) return {review:null};
    return {review:await this.withReviewFreshness(row.result,draft.semanticHash)};
  }

  private async withReviewFreshness(result: {semanticHash:string;ruleSetVersion:string;pricingSnapshotId:string|null},semanticHash:string) {
    const pricing = await pricingFor(pool);
    return {...result,stale:result.semanticHash!==semanticHash || result.ruleSetVersion!==ruleSetVersion || Boolean(result.pricingSnapshotId && result.pricingSnapshotId!==pricing.id)};
  }

  @Get('projects/:id/reviews/:reviewId')
  async getReview(@Headers('authorization') auth: string, @Param('id',ParseUUIDPipe) id: string, @Param('reviewId') reviewId: string) {
    const draft = await projects.draft(await act(auth),id);
    const row = (await pool.query('SELECT result FROM architecture_reviews WHERE project_id=$1 AND id=$2',[id,reviewId])).rows[0];
    if (!row) throw new NotFoundException('Architecture review not found.');
    return this.withReviewFreshness(row.result,draft.semanticHash);
  }

  @Post('projects/:id/compare')
  async compare(@Headers('authorization') auth: string, @Param('id',ParseUUIDPipe) id: string, @Body() body: unknown) {
    const owner = await act(auth);
    const input = object(body);
    const baseline = object(input.baseline), candidate = object(input.candidate);
    if ([baseline,candidate].some(ref=>ref.versionId===undefined && !Number.isInteger(ref.expectedRevision))) throw new BadRequestException('Specify a saved version or expected draft revision.');
    const a = await this.analysisSnapshot(owner,id,baseline), b = await this.analysisSnapshot(owner,id,candidate);
    const pricing = await pricingFor(pool);
    // Recompute both against one pinned pricing capture; expected revisions prevent a concurrent draft edit changing the comparison.
    const ae = await this.costRun(owner,id,{...baseline,pricingSnapshotId:pricing.id},false);
    const be = await this.costRun(owner,id,{...candidate,pricingSnapshotId:pricing.id},false);
    const ar = await this.reviewRun(owner,id,{...baseline,estimateId:ae.id});
    const br = await this.reviewRun(owner,id,{...candidate,estimateId:be.id});
    return {...compareArchitecture(a.snapshot,b.snapshot,ae,be,ar,br),baseline:{snapshot:a.snapshot,revision:a.revision,estimate:ae,review:ar},candidate:{snapshot:b.snapshot,revision:b.revision,estimate:be,review:br},pricingSnapshotId:pricing.id,ruleSetVersion};
  }

  @Get('projects/:id/export')
  async exportSnapshot(@Headers('authorization') auth: string, @Param('id',ParseUUIDPipe) id: string, @Query('versionId') versionId?: string, @Query('expectedRevision') revision?: string, @Query('format') format?: string) {
    const draft = await this.analysisSnapshot(await act(auth),id,{versionId,expectedRevision:revision===undefined?undefined:Number(revision)});
    const validation = validateGraph(draft.snapshot,await catalogFor(pool,draft.snapshot.catalogVersion));
    if (!validation.valid) throw new UnprocessableEntityException({code:'INVALID_ARCHITECTURE',details:validation});
    if (format === 'report') {
      const latestReview = (await pool.query('SELECT result FROM architecture_reviews WHERE project_id=$1 AND snapshot_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1',[id,draft.snapshotId])).rows[0]?.result??null;
      const estimate = latestReview?.estimateId
        ? (await pool.query('SELECT result FROM cost_estimates WHERE project_id=$1 AND id=$2',[id,latestReview.estimateId])).rows[0]?.result??null
        : (await pool.query("SELECT result FROM cost_estimates WHERE project_id=$1 AND snapshot_id=$2 AND context->>'scenario'='baseline' ORDER BY created_at DESC,id DESC LIMIT 1",[id,draft.snapshotId])).rows[0]?.result??null;
      return {reportVersion:'1.0',snapshot:draft.snapshot,snapshotId:draft.snapshotId,revision:draft.revision,analysis:{review:latestReview,estimate}};
    }
    if (format!==undefined && format!=='graph') throw new BadRequestException('Unsupported export format.');
    return draft.snapshot;
  }

  @Post('projects/:id/cost-estimates')
  async createEstimate(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.costRun(await act(auth),id,object(body),false);
  }

  @Post('projects/:id/cost-estimates/scenarios')
  async compareScenarios(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.costRun(await act(auth),id,object(body),true);
  }

  @Get('projects/:id/cost-estimates/:estimateId')
  async getEstimate(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string, @Param('estimateId') estimateId: string) {
    await projects.draft(await act(auth),id);
    const row = (await pool.query('SELECT result FROM cost_estimates WHERE project_id=$1 AND id=$2',[id,estimateId])).rows[0];
    if (!row) throw new NotFoundException('Cost estimate not found.');
    return row.result;
  }

  @Get('projects')
  async list(@Headers('authorization') auth: string, @Query('q') search?: string, @Query('after') after?: string) {
    return projects.list(await act(auth), search, after);
  }

  @Post('projects')
  async create(@Headers('authorization') auth: string, @Body() body: unknown) {
    return projects.create(await act(auth), object(body));
  }

  @Get('projects/:id')
  async get(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string) {
    return projects.get(await act(auth), id);
  }

  @Patch('projects/:id')
  async rename(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return projects.rename(await act(auth), id, object(body).name);
  }

  @Delete('projects/:id')
  @HttpCode(204)
  async remove(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string) {
    await projects.delete(await act(auth), id);
  }

  @Get('projects/:id/draft')
  async draft(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string) {
    return projects.draft(await act(auth), id);
  }

  @Put('projects/:id/draft')
  async saveDraft(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string | undefined, @Body() body: unknown) {
    return projects.saveDraft(await act(auth), id, key, object(body));
  }

  @Get('projects/:id/versions')
  async versions(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string) {
    return projects.versions(await act(auth), id);
  }

  @Post('projects/:id/versions')
  async saveVersion(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string | undefined, @Body() body: unknown) {
    return projects.saveVersion(await act(auth), id, key, object(body));
  }

  @Get('projects/:id/versions/:version')
  async version(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseUUIDPipe) version: string) {
    return projects.version(await act(auth), id, version);
  }

  @Post('projects/:id/versions/:version/restore')
  @HttpCode(200)
  async restore(@Headers('authorization') auth: string, @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseUUIDPipe) version: string, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown) {
    return projects.restore(await act(auth), id, version, key, object(body));
  }
}

@Controller('api/v1/catalog')
class CatalogController {
  @Get('rulesets')
  async rulesets(@Headers('authorization') auth: string) {
    await act(auth);
    const rows = (await pool.query('SELECT id,manifest,published_at FROM ruleset_versions ORDER BY published_at DESC')).rows;
    return {items:rows.length?rows.map(row=>({version:row.id,ruleCount:row.manifest.rules.length,publishedAt:row.published_at})):[{version:ruleSetVersion,ruleCount:ruleDefinitions.length}]};
  }

  @Get('rulesets/:version/rules')
  async rules(@Headers('authorization') auth: string, @Param('version') version: string) {
    await act(auth);
    const row = (await pool.query('SELECT manifest FROM ruleset_versions WHERE id=$1',[version])).rows[0];
    if (!row && version!==ruleSetVersion) throw new NotFoundException('Ruleset not found.');
    return {version,items:row?.manifest.rules??ruleDefinitions};
  }

  @Get('services')
  async list(@Headers('authorization') auth: string, @Query('version') version?: string, @Query('region') region?: string) {
    await act(auth);
    const catalog = await catalogFor(pool, version);
    if (region && !catalog.regions.some(item => item === region)) throw new BadRequestException('Unsupported Region.');
    return catalog;
  }

  @Get('sources')
  async sources(@Headers('authorization') auth: string, @Query('version') version?: string) {
    await act(auth);
    return catalogEvidence(pool, version);
  }

  @Get('options')
  async options(@Headers('authorization') auth: string, @Query('version') version?: string, @Query('region') region?: string) {
    const catalog = await this.list(auth, version, region);
    return { version: catalog.version, options: (catalog.options ?? []).filter(item => !region || item.region === region || item.region === 'global') };
  }

  @Get('pricing')
  async pricing(@Headers('authorization') auth: string, @Query('region') region: string, @Query('meter') meter: string,
    @Query('pricingSnapshotId') id?: string, @Query('geography') geography?: string,
    @Query('instanceType') instanceType?: string, @Query('currency') currency?: string, @Query('term') term?: string,
    @Query('dbInstanceClass') dbInstanceClass?: string, @Query('multiAZ') multiAZ?: string, @Query('storageType') storageType?: string,
    @Query('deliveryType') deliveryType?: string) {
    await act(auth);
    if (!regions.includes(region as Region) || !meter || (multiAZ !== undefined && !['true','false'].includes(multiAZ))) throw new BadRequestException('Supported Region and meter are required; multiAZ must be true or false.');
    const pricing = await pricingFor(pool,id);
    const result = lookupPrice(pricing.prices,region as Region,meter,{ViewerGeography:geography,
      InstanceType:instanceType,OperatingSystem:'Linux',VolumeType:'gp3',StorageClass:'STANDARD',Architectures:['x86_64'],
      Type:'application',ProtocolType:'HTTP',Engine:'postgres',DBInstanceClass:dbInstanceClass,MultiAZ:multiAZ === undefined ? undefined : multiAZ === 'true',StorageType:storageType,
      BillingMode:'PAY_PER_REQUEST',TableClass:'STANDARD',FifoQueue:false,FifoTopic:false,DeliveryType:deliveryType},{currency,term});
    return { pricingSnapshotId:pricing.id, ...result };
  }

  @Get('resources/:type')
  async resource(@Headers('authorization') auth: string, @Param('type') type: string, @Query('version') version?: string) {
    const catalog = await this.list(auth, version);
    const resource = catalog.resources.find(item => item.type === type);
    if (!resource) throw new NotFoundException('Resource type not found.');
    return { version: catalog.version, resource };
  }

  @Get('relationships')
  async relationships(@Headers('authorization') auth: string, @Query('version') version?: string) {
    const catalog = await this.list(auth, version);
    return { version: catalog.version, relations: catalog.relations };
  }
}

@Controller('api/v1/projects/:id/agent')
class AgentController {
  @Post('messages')
  async submit(@Headers('authorization') auth:string,@Param('id',ParseUUIDPipe) id:string,@Headers('idempotency-key') key:string|undefined,@Body() body:unknown) {
    return agent.submit(await act(auth),id,object(body),key);
  }
  @Get('messages')
  async history(@Headers('authorization') auth:string,@Param('id',ParseUUIDPipe) id:string) {return agent.history(await act(auth),id);}
  @Get('runs/:run')
  async get(@Headers('authorization') auth:string,@Param('id',ParseUUIDPipe) id:string,@Param('run',ParseUUIDPipe) run:string) {return agent.get(await act(auth),id,run);}
  @Post('runs/:run/cancel')
  @HttpCode(200)
  async cancel(@Headers('authorization') auth:string,@Param('id',ParseUUIDPipe) id:string,@Param('run',ParseUUIDPipe) run:string) {return agent.cancel(await act(auth),id,run);}
  @Get('runs/:run/artifacts/:artifact')
  async artifact(@Headers('authorization') auth:string,@Param('id',ParseUUIDPipe) id:string,@Param('run',ParseUUIDPipe) run:string,@Param('artifact') artifact:string) {return agent.artifact(await act(auth),id,run,artifact);}
  @Get('runs/:run/events')
  async events(@Headers('authorization') auth:string,@Param('id',ParseUUIDPipe) id:string,@Param('run',ParseUUIDPipe) run:string,@Req() req:Request,@Res() res:Response) {
    const owner=await act(auth);let cursor=String(req.headers['last-event-id']??'0');
    let batch=await agent.events(owner,id,run,cursor);
    res.setHeader('Content-Type','text/event-stream; charset=utf-8');res.setHeader('Cache-Control','no-cache, no-transform');res.setHeader('X-Accel-Buffering','no');res.flushHeaders();
    let closed=false;res.on('close',()=>{closed=true;});
    const deadline=Date.now()+65_000;
    try {
      while(!closed&&Date.now()<deadline) {
        for(const event of batch.events){cursor=event.id;res.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`);}
        if(['completed','failed','cancelled'].includes(batch.run.status)&&batch.events.length<100)break;
        if(!batch.events.length)res.write(': keep-alive\n\n');
        await delay(350);if(closed)break;batch=await agent.events(owner,id,run,cursor);
      }
    }catch{if(!closed)res.write('event: stream.error\ndata: {"code":"STREAM_RECONNECT"}\n\n');}finally{if(!closed)res.end();}
  }
}

@Module({ controllers: [HealthController, ProjectController, CatalogController, AgentController] })
class AppModule {}

const app = await NestFactory.create(AppModule, { bodyParser: false, logger: ['error', 'warn'] });
app.use((request: Request, response: Response, next: NextFunction) => {
  const requestId = randomUUID();
  const started = performance.now();
  response.setHeader('X-Request-Id', requestId);
  response.once('finish', () => {
    console.log(JSON.stringify({ event: 'http.request', requestId, method: request.method,
      route: request.route?.path ?? 'unmatched', status: response.statusCode, durationMs: Math.round(performance.now()-started) }));
  });
  response.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(json({ limit: '1mb' }));
app.use((error: { status?: number }, _request: Request, response: Response, _next: NextFunction) => {
  if (error.status === 400 || error.status === 413 || error.status === 415) {
    return response.status(error.status).json({
      code: 'INVALID_BODY', message: 'Invalid or oversized JSON body.', requestId: response.getHeader('X-Request-Id'),
    });
  }
  return _next(error);
});
app.useGlobalFilters(new Errors());
await app.listen(config.port, '127.0.0.1');
agent.start();
console.log('ArchPilot API', config.profile, await app.getUrl());
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    agent.stop();
    await app.close();
    await pool.end();
  });
}
