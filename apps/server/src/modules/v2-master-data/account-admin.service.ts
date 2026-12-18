import { randomUUID } from 'node:crypto';
import { storePermissionCodes } from '../../common/store-post-access';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { hash } from 'bcryptjs';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf
} from 'class-validator';
import { PrismaService } from '../../database/prisma.service';

class Bindings {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @Length(1, 191, { each: true })
  postIds!: string[];
}

export class OpenAccount extends Bindings {
  @IsOptional() @IsString() @Length(1, 191) employeeId?: string;
  @Matches(/^1[3-9]\d{9}$/) username!: string;
  @IsString() @Matches(/\S/) @MaxLength(80) displayName!: string;
  @IsString() @Matches(/\S/) @Length(8, 72) password!: string;
}

export class EditAccount {
  @IsDateString() updatedAt!: string;
  @ValidateIf((_, v) => v !== undefined) @IsIn(['ACTIVE', 'DISABLED']) status?:
    'ACTIVE' | 'DISABLED';
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  @Length(8, 72)
  password?: string;
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  @MaxLength(80)
  displayName?: string;
  @ValidateIf((_, v) => v !== undefined)
  @Matches(/^1[3-9]\d{9}$/)
  username?: string;
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @Length(1, 191, { each: true })
  postIds?: string[];
}

export class PostDefinition {
  @IsString() @Matches(/\S/) @MaxLength(80) name!: string;
  @IsString() @Length(1, 191) roleId!: string;
  @IsBoolean() enabled!: boolean;
}

export class SavePost extends PostDefinition {
  @IsString() @Length(1, 191) storeId!: string;
  @IsOptional() @IsDateString() updatedAt?: string;
}

const openStore = { deletedAt: null, status: { not: 'CLOSED' } } as const;
const assignable = {
  enabled: true,
  deletedAt: null,
  code: { not: 'super_admin' }
};
const accountSelect = {
  id: true,
  username: true,
  displayName: true,
  status: true,
  lastLoginAt: true,
  usesStorePosts: true,
  updatedAt: true,
  mustChangePassword: true,
  employee: {
    select: { id: true, employeeNo: true, name: true, status: true }
  },
  roles: { select: { role: { select: { code: true, name: true } } } },
  postBindings: { select: { postId: true } }
} satisfies Prisma.V2AccountSelect;

function checkVersion(current: Date, expected?: string) {
  if (!expected || current.getTime() !== Date.parse(expected))
    throw new ConflictException('资料已变更，请刷新后重试');
}
async function passwordHash(password: string) {
  if (Buffer.byteLength(password) > 72)
    throw new BadRequestException('密码不能超过 72 字节');
  return hash(password, 12);
}

@Injectable()
export class AccountAdminService {
  constructor(private readonly db: PrismaService) {}

  async catalog() {
    const [accounts, employees, stores, posts, roles] =
      await this.db.$transaction([
        this.db.v2Account.findMany({
          where: { deletedAt: null },
          select: accountSelect,
          orderBy: { displayName: 'asc' }
        }),
        this.db.v2Employee.findMany({
          where: { status: 'ACTIVE', deletedAt: null, account: null },
          select: { id: true, employeeNo: true, name: true, phone: true },
          orderBy: { name: 'asc' }
        }),
        this.db.v2Store.findMany({
          where: openStore,
          select: { id: true, name: true },
          orderBy: { name: 'asc' }
        }),
        this.db.v2AccessPost.findMany({
          where: { store: openStore },
          orderBy: [{ storeId: 'asc' }, { name: 'asc' }],
          include: { _count: { select: { accounts: true } } }
        }),
        this.db.v2Role.findMany({
          where: assignable,
          select: {
            id: true,
            name: true,
            permissions: {
              select: { permission: { select: { name: true, code: true } } }
            }
          },
          orderBy: { name: 'asc' }
        })
      ]);
    return {
      accounts,
      employees,
      stores,
      posts,
      roles: roles.map(({ permissions, ...role }) => ({
        ...role,
        actions: permissions
          .filter((p) => storePermissionCodes.has(p.permission.code))
          .map((p) => p.permission.name)
      }))
    };
  }

  private async write<T>(action: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this.db.$transaction(action, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2034'].includes(error.code)
      )
        throw new ConflictException('记录重复或已变更，请刷新后重试');
      throw error;
    }
  }

  private async validatePosts(tx: Prisma.TransactionClient, ids: string[]) {
    const count = await tx.v2AccessPost.count({
      where: {
        id: { in: ids },
        enabled: true,
        store: openStore,
        role: assignable
      }
    });
    if (count !== ids.length)
      throw new BadRequestException('岗位、角色或门店已不可用，请重新选择');
  }

  private async validateLogin(
    tx: Prisma.TransactionClient,
    username: string,
    employeeId?: string
  ) {
    if (
      (await tx.user.findFirst({
        where: { username, deletedAt: null },
        select: { id: true }
      })) ||
      (await tx.v2Employee.findFirst({
        where: { phone: username, deletedAt: null, id: { not: employeeId } },
        select: { id: true }
      }))
    )
      throw new BadRequestException('登录手机号已被其他用户或员工使用');
  }

  async open(dto: OpenAccount, actorId: string) {
    const digest = await passwordHash(dto.password);
    return this.write(async (tx) => {
      if (
        dto.employeeId &&
        !(await tx.v2Employee.findFirst({
          where: {
            id: dto.employeeId,
            status: 'ACTIVE',
            deletedAt: null,
            account: null
          },
          select: { id: true }
        }))
      )
        throw new BadRequestException('员工不在职或已有账号');
      await this.validateLogin(tx, dto.username, dto.employeeId);
      await this.validatePosts(tx, dto.postIds);
      const account = await tx.v2Account.create({
        data: {
          employeeId: dto.employeeId,
          displayName: dto.displayName.trim(),
          username: dto.username,
          passwordHash: digest,
          mustChangePassword: true,
          usesAccountRoles: true,
          usesStorePosts: true,
          createdBy: actorId,
          updatedBy: actorId,
          postBindings: {
            create: dto.postIds.map((postId) => ({
              postId,
              createdBy: actorId
            }))
          }
        },
        select: { id: true, displayName: true }
      });
      await tx.v2AuthorizationAudit.create({
        data: {
          actorId,
          subject: 'ACCOUNT_OPEN',
          subjectId: account.id,
          subjectName: account.displayName,
          after: { employeeId: dto.employeeId ?? null, postIds: dto.postIds }
        }
      });
      return account;
    });
  }

  async edit(id: string, dto: EditAccount, actorId: string) {
    if (
      !dto.status &&
      !dto.password &&
      !dto.displayName &&
      !dto.username &&
      !dto.postIds
    )
      throw new BadRequestException('请提交要修改的账号信息');
    const digest = dto.password ? await passwordHash(dto.password) : undefined;
    return this.write(async (tx) => {
      const old = await tx.v2Account.findFirst({
        where: { id, deletedAt: null },
        select: accountSelect
      });
      if (!old) throw new NotFoundException('账号不存在');
      if (
        actorId === id ||
        old.roles.some((r) => r.role.code === 'super_admin')
      )
        throw new ForbiddenException('不能修改本人或超级管理员账号');
      checkVersion(old.updatedAt, dto.updatedAt);
      if (
        dto.status === 'ACTIVE' &&
        old.employee &&
        old.employee.status !== 'ACTIVE'
      )
        throw new BadRequestException('员工不在职，不能启用');
      const changedLogin =
        dto.username !== undefined && dto.username !== old.username;
      if (changedLogin)
        await this.validateLogin(tx, dto.username!, old.employee?.id);
      if (dto.postIds) {
        await this.validatePosts(tx, dto.postIds);
        await tx.v2AccountPost.deleteMany({ where: { accountId: id } });
        if (dto.postIds.length)
          await tx.v2AccountPost.createMany({
            data: dto.postIds.map((postId) => ({
              postId,
              accountId: id,
              createdBy: actorId
            }))
          });
      }
      const updated = await tx.v2Account.update({
        where: { id },
        data: {
          updatedBy: actorId,
          displayName: dto.displayName?.trim(),
          username: dto.username,
          status: dto.status,
          ...(digest ? { passwordHash: digest, mustChangePassword: true } : {}),
          ...(dto.postIds
            ? { usesAccountRoles: true, usesStorePosts: true }
            : {}),
          ...(dto.status || changedLogin || digest || dto.postIds
            ? { sessionVersion: { increment: 1 } }
            : {})
        },
        select: accountSelect
      });
      const snapshot = (a: typeof old) => ({
        status: a.status,
        usesStorePosts: a.usesStorePosts,
        displayName: a.displayName,
        postIds: a.postBindings.map((b) => b.postId)
      });
      await tx.v2AuthorizationAudit.create({
        data: {
          actorId,
          subject: 'ACCOUNT_EDIT',
          subjectId: id,
          subjectName: updated.displayName,
          before: snapshot(old),
          after: {
            ...snapshot(updated),
            changedLogin,
            resetPassword: Boolean(digest)
          }
        }
      });
      return { id };
    });
  }

  async createPostsForAllStores(dto: PostDefinition, actorId: string) {
    return this.write(async (tx) => {
      const name = dto.name.trim();
      const role = await tx.v2Role.findFirst({
        where: { id: dto.roleId, ...assignable },
        select: { id: true }
      });
      if (!role) throw new BadRequestException('角色不可用，请重新选择');

      // Match names using the same MySQL collation as the store/name unique key.
      const stores = await tx.v2Store.findMany({
        where: openStore,
        select: {
          id: true,
          name: true,
          accessPosts: { where: { name }, select: { id: true } }
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }]
      });
      if (!stores.length) throw new BadRequestException('暂无可添加岗位的门店');
      const created: { id: string; name: string }[] = [];
      const skipped: typeof created = [];
      for (const { id, name: storeName, accessPosts } of stores) {
        (accessPosts.length ? skipped : created).push({ id, name: storeName });
      }
      if (created.length) {
        const batchId = randomUUID();
        const posts = created.map(({ id: storeId }) => ({
          id: randomUUID(),
          storeId,
          name,
          roleId: role.id,
          enabled: dto.enabled
        }));
        await tx.v2AccessPost.createMany({ data: posts });
        await tx.v2AuthorizationAudit.createMany({
          data: posts.map(({ id, ...fields }) => ({
            actorId,
            subject: 'STORE_POST',
            subjectId: id,
            subjectName: name,
            after: { ...fields, batchId }
          }))
        });
      }
      return { name, created, skipped };
    });
  }

  async savePost(id: string | null, dto: SavePost, actorId: string) {
    return this.write(async (tx) => {
      const old = id
        ? await tx.v2AccessPost.findUnique({ where: { id } })
        : null;
      if (id && (!old || old.storeId !== dto.storeId))
        throw new BadRequestException('岗位不属于该门店');
      if (old) checkVersion(old.updatedAt, dto.updatedAt);
      if (
        !(await tx.v2Store.findFirst({
          where: { id: dto.storeId, ...openStore },
          select: { id: true }
        })) ||
        !(await tx.v2Role.findFirst({
          where: { id: dto.roleId, ...assignable },
          select: { id: true }
        }))
      )
        throw new BadRequestException('无效门店或角色');
      const data = {
        name: dto.name.trim(),
        storeId: dto.storeId,
        roleId: dto.roleId,
        enabled: dto.enabled
      };
      const post = id
        ? await tx.v2AccessPost.update({ where: { id }, data })
        : await tx.v2AccessPost.create({ data });
      await tx.v2AuthorizationAudit.create({
        data: {
          actorId,
          subject: 'STORE_POST',
          subjectId: post.id,
          subjectName: post.name,
          before: old
            ? {
                name: old.name,
                storeId: old.storeId,
                roleId: old.roleId,
                enabled: old.enabled
              }
            : undefined,
          after: data
        }
      });
      return { id: post.id };
    });
  }
}
