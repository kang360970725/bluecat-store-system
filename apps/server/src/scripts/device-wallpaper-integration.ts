import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import sharp from 'sharp';
import type { CurrentUser } from '@bluecat/shared';
import { responseInterceptor } from '../common/response.interceptor';
import { DatabaseModule } from '../database/database.module';
import { PrismaService } from '../database/prisma.service';
import { V2DeviceMonitorModule } from '../modules/v2-device-monitor/v2-device-monitor.module';
import { TaskEvidenceObjectStorage } from '../modules/v2-operational-tasks/task-evidence-storage';

const key = randomBytes(32).toString('hex');
const admin = { id: 'test-admin', roles: ['super_admin'] } as CurrentUser;
@Injectable()
class FixtureStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: key
    });
  }
  validate(user: CurrentUser) {
    return user;
  }
}
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    DatabaseModule,
    V2DeviceMonitorModule
  ],
  providers: [FixtureStrategy]
})
class Fixture {}

async function main() {
  assert.equal(
    process.env.DATABASE_URL,
    'mysql://root@127.0.0.1:34346/bluecat_wallpaper_test?connection_limit=5'
  );
  assert.equal(process.env.DEVICE_MONITOR_REDIS_URL, 'redis://127.0.0.1:34347');
  const files = new Map<string, Buffer>();
  const testing = await Test.createTestingModule({ imports: [Fixture] })
    .overrideProvider(TaskEvidenceObjectStorage)
    .useValue({
      put: async (image: Buffer, namespace: string) => {
        assert.ok(
          ['device-wallpaper', 'device-announcement'].includes(namespace)
        );
        const objectKey =
          namespace + '/' + randomBytes(8).toString('hex') + '.jpg';
        files.set(objectKey, image);
        return {
          objectKey,
          checksumSha256: createHash('sha256').update(image).digest('hex')
        };
      },
      get: async (filename: string, sha256: string) => {
        const found = files.get(filename)!;
        assert.equal(sha256, createHash('sha256').update(found).digest('hex'));
        return found;
      },
      delete: async (filename: string) => {
        files.delete(filename);
      }
    })
    .compile();
  const app = testing.createNestApplication({ logger: ['error'] });
  app.useGlobalInterceptors(responseInterceptor);
  try {
    await app.listen(0, '127.0.0.1');
    const db = app.get(PrismaService);
    const base = (await app.getUrl()) + '/v2/device-monitor';
    const signer = new JwtService({ secret: key });
    const auth = 'Bearer ' + signer.sign(admin);
    const wrongAuth = 'Bearer ' + signer.sign({ id: 'ordinary', roles: [] });
    const prefix = randomBytes(8).toString('hex');
    const org = await db.v2Organization.create({
      data: { type: 'HEADQUARTERS', name: 'Fixture', code: prefix }
    });
    const store = await db.v2Store.create({
      data: {
        organizationId: org.id,
        name: 'Fixture',
        code: prefix,
        status: 'OPERATING'
      }
    });
    const closed = await db.v2Store.create({
      data: {
        organizationId: org.id,
        name: 'Closed fixture',
        code: prefix + '-closed',
        status: 'CLOSED'
      }
    });
    const machines = await Promise.all(
      [
        {
          storeId: store.id,
          seat: '01',
          deviceId: '1'.repeat(32),
          token: randomBytes(32).toString('hex')
        },
        {
          storeId: store.id,
          seat: '02',
          deviceId: '2'.repeat(32),
          token: randomBytes(32).toString('hex')
        },
        {
          storeId: closed.id,
          seat: '01',
          deviceId: '3'.repeat(32),
          token: randomBytes(32).toString('hex')
        }
      ].map(async ({ token, ...entry }) => {
        const row = await db.v2DeviceTerminal.create({
          data: {
            ...entry,
            credentialHash: createHash('sha256').update(token).digest('hex')
          }
        });
        return { ...row, token };
      })
    );
    const json = async <T>(
      route: string,
      authorization = auth,
      body?: unknown,
      method = 'POST'
    ): Promise<{ code: number; data: T }> => {
      const response = await fetch(
        base + route,
        body === undefined
          ? { headers: { Authorization: authorization } }
          : {
              method,
              headers: {
                Authorization: authorization,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify(body)
            }
      );
      if (!response.ok) return { code: response.status, data: undefined as T };
      return { code: response.status, data: (await response.json()).data as T };
    };
    assert.equal((await json('/wallpapers', wrongAuth)).code, 403);
    async function upload(
      name: string,
      body: Uint8Array,
      route = '/wallpapers'
    ) {
      const form = new FormData();
      form.append('name', name);
      form.append(
        'image',
        new Blob([Uint8Array.from(body)], { type: 'image/png' }),
        name + '.png'
      );
      const result = await fetch(base + route, {
        method: 'POST',
        headers: { Authorization: auth },
        body: form
      });
      return {
        code: result.status,
        data: (await result.json()).data as { id: string }
      };
    }
    const malformed = await upload('fake', Buffer.from('not a picture'));
    assert.equal(malformed.code, 400);
    const png = await sharp({
      create: { width: 220, height: 120, channels: 3, background: '#1f244a' }
    })
      .png()
      .toBuffer();
    const first = await upload('First', png);
    const second = await upload('Second', png);
    assert.equal(first.code, 201);
    const publish = async (
      assetId: string,
      target = store.id,
      terminal = machines[0].id
    ) =>
      json<{ revision: string; affected: number }>(
        '/wallpapers/stores/' + target + '/publish',
        auth,
        { terminalIds: [terminal], wallpaperId: assetId }
      );
    assert.equal(
      (await publish(first.data.id, closed.id, machines[2].id)).code,
      409
    );
    const assignment = await publish(first.data.id);
    assert.equal(assignment.data.affected, 1);
    const revision = assignment.data.revision;
    const imageRoute = base + '/wallpapers/device/' + revision;
    const headers = (index: number) => ({
      Authorization: 'Bearer ' + machines[index].token,
      'X-BlueCat-Device': machines[index].deviceId!
    });
    assert.equal((await fetch(imageRoute)).status, 401);
    assert.equal(
      (await fetch(imageRoute, { headers: headers(1) })).status,
      409
    );
    const image = await fetch(imageRoute, { headers: headers(0) });
    assert.equal(image.status, 200);
    const jpg = Buffer.from(await image.arrayBuffer());
    assert.equal((await sharp(jpg).metadata()).format, 'jpeg');
    assert.equal(
      image.headers.get('x-bluecat-sha256'),
      createHash('sha256').update(jpg).digest('hex')
    );
    const report = await fetch(imageRoute + '/status', {
      method: 'POST',
      headers: { ...headers(0), 'Content-Type': 'application/json' },
      body: '{"status":"applied"}'
    });
    assert.equal(report.status, 201);
    assert.equal(
      (await db.v2DeviceTerminal.findUnique({ where: { id: machines[0].id } }))
        ?.wallpaperStatus,
      'applied'
    );
    const other = await publish(second.data.id);
    assert.equal(other.code, 201);
    const repeat = await publish(second.data.id);
    assert.equal(repeat.code, 201);
    const restore = await json<{ revision: string }>(
      '/wallpapers/stores/' + store.id + '/restore',
      auth,
      { terminalIds: [machines[0].id] }
    );
    assert.equal(restore.code, 201);
    assert.equal(
      (await db.v2DeviceTerminal.findUnique({ where: { id: machines[0].id } }))
        ?.wallpaperId,
      first.data.id
    );

    const startedAt = new Date(Date.now() - 400_000);
    const expiresAt = new Date(+startedAt + 300_000);
    const station = machines[0];
    const diag = await db.v2DeviceDiagnostic.create({
      data: {
        startedAt,
        expiresAt,
        startedBy: admin.id,
        terminalId: station.id
      }
    });
    const uploadBody = {
      schema: 1,
      device: station.deviceId,
      version: '0.4.0',
      points: [
        {
          at: new Date(+startedAt + 1100).toISOString(),
          kind: 'diagnostic',
          captureId: diag.id,
          payload: { cpuPercent: 70 }
        }
      ],
      frames: [
        {
          diagnosticId: diag.id,
          slot: 0,
          application: 'CS2',
          frames: 600,
          durationMs: 10000,
          maxMs: 35,
          bins: { 16: 590, 35: 10 }
        }
      ]
    };
    const ingest = await json<{
      wallpaper: { revision: string; assetId: string };
    }>('/ingest', headers(0).Authorization, uploadBody);
    assert.equal(ingest.code, 200);
    assert.equal(ingest.data.wallpaper.revision, restore.data.revision);
    const result = await json<{
      diagnosticReport: {
        state: string;
        games: { avgFps: number }[];
        hostSamples: number;
      };
    }>('/terminals/' + station.id + '/points?capture=' + diag.id);
    assert.equal(result.data.diagnosticReport.state, 'complete');
    assert.equal(result.data.diagnosticReport.games[0].avgFps, 60);
    assert.equal(result.data.diagnosticReport.hostSamples, 1);
    const announcementRoute = `/stores/${store.id}/announcements`;
    const entry = {
      title: 'Pilot event',
      body: 'Desktop card test',
      start: new Date(Date.now() - 60_000).toISOString(),
      end: new Date(Date.now() + 300_000).toISOString()
    };
    const publication = {
      allStore: false,
      terminalIds: [machines[1].id],
      entries: [
        entry,
        {
          ...entry,
          title: 'Expired',
          start: startedAt.toISOString(),
          end: expiresAt.toISOString()
        }
      ]
    };
    assert.equal((await json(announcementRoute, wrongAuth)).code, 403);
    assert.equal(
      (
        await json(
          announcementRoute,
          auth,
          { ...publication, terminalIds: [machines[2].id] },
          'PUT'
        )
      ).code,
      400
    );
    assert.equal(
      (
        await json(
          announcementRoute,
          auth,
          { ...publication, entries: [{ ...entry, end: entry.start }] },
          'PUT'
        )
      ).code,
      400
    );
    assert.equal(
      (await json(announcementRoute, auth, publication, 'PUT')).code,
      200
    );
    const announcementIngest = (index: number, desktopImages = false) =>
      json<{
        announcements: {
          title: string;
          imageId?: string;
          remainingMs: number;
        }[];
      }>('/ingest', headers(index).Authorization, {
        schema: 1,
        device: machines[index].deviceId,
        desktop: true,
        desktopImages,
        version: desktopImages ? '0.5.1' : '0.5.0',
        points: []
      });
    const selectedSeat = await announcementIngest(1);
    assert.equal(selectedSeat.code, 200);
    assert.deepEqual(
      selectedSeat.data.announcements.map(({ title }) => title),
      [entry.title]
    );
    assert.equal(selectedSeat.data.announcements[0].remainingMs, 90_000);
    await new Promise((resolve) => setTimeout(resolve, 1550));
    assert.deepEqual((await announcementIngest(0)).data.announcements, []);
    assert.equal(
      (await json(announcementRoute, auth, { entries: [] }, 'PUT')).code,
      200
    );
    assert.deepEqual((await announcementIngest(1)).data.announcements, []);
    const ad = await upload('Banner', png, '/announcements/images');
    assert.equal(ad.code, 201);
    const adPath = `/announcements/images/${ad.data.id}`;
    const picture = { ...entry, title: '', body: '', imageId: ad.data.id };
    assert.equal(
      (
        await fetch(base + adPath + '/preview', {
          headers: { Authorization: auth }
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(base + `/wallpapers/${ad.data.id}/preview`, {
          headers: { Authorization: auth }
        })
      ).status,
      404
    );
    assert.equal(
      (await fetch(base + adPath + '/device', { headers: headers(1) })).status,
      404
    );
    assert.equal(
      (
        await json(
          announcementRoute,
          auth,
          {
            ...publication,
            entries: [{ ...picture, imageId: first.data.id }]
          },
          'PUT'
        )
      ).code,
      400
    );
    assert.equal(
      (
        await json(
          announcementRoute,
          auth,
          {
            ...publication,
            entries: [picture, { ...entry, imageId: ad.data.id }]
          },
          'PUT'
        )
      ).code,
      200
    );
    assert.equal((await fetch(base + adPath + '/device')).status, 401);
    assert.equal(
      (await fetch(base + adPath + '/device', { headers: headers(0) })).status,
      404
    );
    const asset = await fetch(base + adPath + '/device', {
      headers: headers(1)
    });
    assert.equal(asset.status, 200);
    assert.equal(
      asset.headers.get('x-bluecat-sha256'),
      createHash('sha256')
        .update(Buffer.from(await asset.arrayBuffer()))
        .digest('hex')
    );
    await new Promise((resolve) => setTimeout(resolve, 1550));
    const oldTerminal = await announcementIngest(1);
    assert.deepEqual(
      oldTerminal.data.announcements.map(({ title, imageId }) => [
        title,
        imageId
      ]),
      [[entry.title, undefined]]
    );
    await new Promise((resolve) => setTimeout(resolve, 1550));
    const newTerminal = await announcementIngest(1, true);
    assert.deepEqual(
      newTerminal.data.announcements.map(({ imageId }) => imageId),
      [ad.data.id, ad.data.id]
    );
    assert.equal(
      (await json(announcementRoute, auth, { entries: [] }, 'PUT')).code,
      200
    );
    assert.equal(
      (await fetch(base + adPath + '/device', { headers: headers(1) })).status,
      404
    );
    console.log(
      'Desktop ad image namespaces, compatibility, authorized downloads and withdrawal verified'
    );
    console.log(
      'Scheduled announcement filtering, scoped delivery, authorization and withdrawal verified'
    );
    console.log(
      'Wallpaper upload, authorization, scoped publish, device acknowledgement, rollback, and completed diagnostic report verified through HTTP and MySQL'
    );
  } finally {
    await app.close();
  }
}
void main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
