import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  ArgumentsHost, BadRequestException, Body, Catch, Controller, Delete, Get, Headers, HttpCode,
  HttpException, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, ServiceUnavailableException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json, type Request, type Response, type NextFunction } from 'express';
import { Pool } from 'pg';
import { identity } from './auth.js';
import { loadConfig } from './config.js';
import { ProjectService } from './projects.js';
import { serviceCatalog } from '@archpilot/model';

const config = loadConfig();
const pool = new Pool({ connectionString: config.databaseUrl, max: 10, connectionTimeoutMillis: 3000 });
const act = identity(config, pool);
const projects = new ProjectService(pool);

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
      await pool.query("SELECT '[1]'::vector FROM schema_migrations WHERE name='001-foundation.sql'");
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
  @Get('services')
  async list(@Headers('authorization') auth: string, @Query('version') version?: string, @Query('region') region?: string) {
    await act(auth);
    if (version && version !== serviceCatalog.version) throw new NotFoundException('Catalog version not found.');
    if (region && !serviceCatalog.regions.some(item => item === region)) throw new BadRequestException('Unsupported Region.');
    return serviceCatalog;
  }

  @Get('resources/:type')
  async resource(@Headers('authorization') auth: string, @Param('type') type: string, @Query('version') version?: string) {
    await this.list(auth, version);
    const resource = serviceCatalog.resources.find(item => item.type === type);
    if (!resource) throw new NotFoundException('Resource type not found.');
    return { version: serviceCatalog.version, resource };
  }

  @Get('relationships')
  async relationships(@Headers('authorization') auth: string, @Query('version') version?: string) {
    await this.list(auth, version);
    return { version: serviceCatalog.version, relations: serviceCatalog.relations };
  }
}

@Module({ controllers: [HealthController, ProjectController, CatalogController] })
class AppModule {}

const app = await NestFactory.create(AppModule, { bodyParser: false, logger: ['error', 'warn'] });
app.use((_request: Request, response: Response, next: NextFunction) => {
  response.setHeader('X-Request-Id', randomUUID());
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
console.log('ArchPilot API', config.profile, await app.getUrl());
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await pool.end();
  });
}
