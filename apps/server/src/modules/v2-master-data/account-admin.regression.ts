import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { compare } from 'bcryptjs';
import type { PrismaService } from '../../database/prisma.service';
import { AccountAdminService } from './account-admin.service';

async function checkPasswordReset() {
  const account = {
    id: 'target',
    username: 'legacy-login',
    displayName: '测试员工',
    status: 'DISABLED',
    updatedAt: new Date(),
    usesStorePosts: false,
    roles: [] as { role: { code: string } }[],
    postBindings: []
  };
  const password = randomUUID();
  const dto = { updatedAt: account.updatedAt.toISOString(), password };
  let writes = 0;
  let audits = 0;
  const tx = {
    v2Account: {
      findFirst: async () => account,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        writes++;
        assert.deepEqual(
          Object.keys(data)
            .filter((key) => data[key] !== undefined)
            .sort(),
          ['mustChangePassword', 'passwordHash', 'sessionVersion', 'updatedBy']
        );
        assert.equal(data.updatedBy, 'actor');
        assert.equal(data.mustChangePassword, true);
        assert.deepEqual(data.sessionVersion, { increment: 1 });
        assert.ok(await compare(password, String(data.passwordHash)));
        return account;
      }
    },
    v2AuthorizationAudit: {
      create: async ({
        data
      }: {
        data: { after: { resetPassword: boolean } };
      }) => {
        audits++;
        assert.equal(data.after.resetPassword, true);
        assert.ok(!JSON.stringify(data).includes(password));
      }
    }
  };
  const admin = new AccountAdminService({
    $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx)
  } as unknown as PrismaService);
  assert.deepEqual(await admin.edit(account.id, dto, 'actor'), {
    id: account.id
  });
  await assert.rejects(admin.edit(account.id, dto, account.id), /不能修改本人/);
  await assert.rejects(
    admin.edit(
      account.id,
      { ...dto, updatedAt: new Date(0).toISOString() },
      'actor'
    ),
    /资料已变更/
  );
  account.roles.push({ role: { code: 'super_admin' } });
  await assert.rejects(admin.edit(account.id, dto, 'actor'), /超级管理员/);
  assert.equal(writes, 1);
  assert.equal(audits, 1);
  console.log('Account password reset checks passed');
}

async function run() {
  await checkPasswordReset();
  const roleId = 'manager';
  const input = { name: ' 店长 ', roleId, enabled: false };
  const stores = [
    { id: 'a', name: '甲店', accessPosts: [{ id: 'existing' }] },
    { id: 'b', name: '乙店', accessPosts: [] },
    { id: 'c', name: '丙店', accessPosts: [] }
  ];
  type Created = {
    id: string;
    storeId: string;
    name: string;
    enabled: boolean;
    roleId: string;
  };
  type Audit = {
    subjectId: string;
    actorId: string;
    after: { batchId: string; storeId: string };
  };
  const created: Created[] = [];
  const audits: Audit[] = [];
  const tx = {
    v2Role: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        assert.deepEqual(where, {
          id: where.id,
          enabled: true,
          deletedAt: null,
          code: { not: 'super_admin' }
        });
        return where.id === roleId ? { id: roleId } : null;
      }
    },
    v2Store: {
      findMany: async ({
        where,
        select
      }: {
        where: unknown;
        select: { accessPosts: { where: unknown } };
      }) => {
        assert.deepEqual(where, { deletedAt: null, status: { not: 'CLOSED' } });
        assert.deepEqual(select.accessPosts.where, { name: '店长' });
        return stores;
      }
    },
    v2AccessPost: {
      createMany: async ({ data }: { data: Created[] }) => {
        created.push(...data);
        for (const post of data)
          stores
            .find((s) => s.id === post.storeId)!
            .accessPosts.push({ id: post.id });
      }
    },
    v2AuthorizationAudit: {
      createMany: async ({ data }: { data: Audit[] }) => {
        audits.push(...data);
      }
    }
  };
  const db = {
    $transaction: (
      work: (client: typeof tx) => Promise<unknown>,
      options: { isolationLevel: string }
    ) => {
      assert.equal(options.isolationLevel, 'Serializable');
      return work(tx);
    }
  } as unknown as PrismaService;
  const admin = new AccountAdminService(db);
  const result = await admin.createPostsForAllStores(input, 'actor');
  assert.deepEqual(
    result.created.map((s) => s.id),
    ['b', 'c']
  );
  assert.deepEqual(result.skipped, [{ id: 'a', name: '甲店' }]);
  assert.equal(created.length, 2);
  assert.equal(audits.length, 2);
  assert.ok(audits[0].after.batchId);
  assert.equal(audits[0].after.batchId, audits[1].after.batchId);
  created.forEach((post, i) => {
    assert.equal(post.name, '店长');
    assert.equal(post.roleId, roleId);
    assert.equal(post.enabled, false);
    assert.equal(audits[i].subjectId, post.id);
    assert.equal(audits[i].after.storeId, post.storeId);
    assert.equal(audits[i].actorId, 'actor');
  });
  const again = await admin.createPostsForAllStores(input, 'actor');
  assert.equal(again.created.length, 0);
  assert.equal(again.skipped.length, 3);
  assert.equal(created.length, 2);
  assert.equal(audits.length, 2);
  await assert.rejects(
    admin.createPostsForAllStores({ ...input, roleId: 'invalid' }, 'actor'),
    /角色不可用/
  );
  stores.length = 0;
  await assert.rejects(
    admin.createPostsForAllStores(input, 'actor'),
    /暂无可添加岗位的门店/
  );
  console.log('All-store account post checks passed');
}

void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
