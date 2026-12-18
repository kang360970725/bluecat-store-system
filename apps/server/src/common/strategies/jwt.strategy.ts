import { postSession } from '../store-post-access';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { CurrentUser } from '@bluecat/shared';
import type { Request } from 'express';
import { PrismaService } from '../../database/prisma.service';
import { readDirectAccountAccess } from '../direct-account-access';
import { activeTestTarget, employeeTestRouteAllowed } from '../employee-test-access';

type JwtPayload = CurrentUser & {
  sub: string;
  employeeTestOperatorSubject?: string;
  employeeTestPolicyVersion?: string;
  employeeTestDeviceDigest?: string;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService, private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      passReqToCallback: true,
      secretOrKey: config.getOrThrow<string>('jwt.secret')
    });
  }

  async validate(request: Pick<Request, 'method' | 'originalUrl'>, payload: JwtPayload): Promise<CurrentUser> {
    if (payload.employeeTestSession || payload.employeeTestOperatorSubject || payload.employeeTestDeviceDigest || payload.employeeTestAuthorizedBy) {
      if (!employeeTestRouteAllowed(request.method, request.originalUrl.split('?')[0]))
        throw new UnauthorizedException('测试身份仅能使用演练功能');
      const target = payload.employeeTestAuthorizedBy
        ? await activeTestTarget(this.prisma, payload.sub, payload.employeeTestAuthorizedBy)
        : null;
      if (!target || target.employeeNo !== payload.username || target.policyVersion !== payload.employeeTestPolicyVersion)
        throw new UnauthorizedException('测试账号授权已失效');
      return {
        id: target.id, username: target.employeeNo, nickname: target.name,
        employeeId: target.employeeId, storeId: target.storeId, orgId: null, positionId: null,
        accessibleStoreIds: [target.storeId], roles: [], permissions: [], employeeTestSession: true,
        employeeTestAuthorizedBy: payload.employeeTestAuthorizedBy
      };
    }
    if (payload.wechatBoundAt && !(await this.prisma.v2AttendanceWechatBinding.findFirst({
      where: { createdAt: new Date(payload.wechatBoundAt), accountId: payload.sub },
      select: { accountId: true }
    }))) throw new UnauthorizedException('微信绑定已失效');
    const account = await readDirectAccountAccess(this.prisma, payload.sub);
    if (account && (!account.active || account.username !== payload.username || account.sessionVersion !== (payload.sessionVersion ?? 0))) throw new UnauthorizedException('账号已停用');
    if (account?.active && account.grants && payload.storeId &&
        !account.grants.some(grant => grant.id === payload.storeId))
      throw new UnauthorizedException('门店岗位已变更，请重新登录');
    if (!account) {
      const legacy = await this.prisma.user.findFirst({
        where: { id: payload.sub, enabled: true, deletedAt: null },
        select: { id: true }
      });
      if (!legacy) throw new UnauthorizedException('账号已停用');
    }
    const direct = account?.active && !('inherited' in account) ? account : null;
    if (account?.active && !('inherited' in account) && account.mustChangePassword &&
        !['/api/auth/me', '/api/auth/change-password'].includes(request.originalUrl.split('?')[0]))
      throw new UnauthorizedException('请先修改初始密码');
    const accessibleStoreIds = account?.active
      ? account.storeIds ?? (await this.prisma.v2Store.findMany({
          where: { deletedAt: null, status: { not: 'CLOSED' } },
          select: { id: true }
        })).map(({ id }) => id)
      : payload.accessibleStoreIds ?? [];
    const storeId = account?.active && !accessibleStoreIds.includes(payload.storeId ?? '')
      ? accessibleStoreIds[0] ?? null
      : payload.storeId;
    return {
      id: payload.sub,
      wechatBoundAt: payload.wechatBoundAt,
      username: payload.username,
      nickname: account?.active ? account.nickname : payload.nickname,
      sessionVersion: account?.active ? account.sessionVersion : undefined,
      orgId: payload.orgId,
      storeId,
      employeeId: payload.employeeId ?? null,
      positionId: payload.positionId ?? null,
      accessibleStoreIds,
      roles: direct?.active
        ? direct.mustChangePassword ? [] : direct.roles
        : payload.roles ?? [],
      permissions: direct?.active
        ? direct.mustChangePassword ? [] : direct.permissions
        : payload.permissions ?? [],
      mustChangePassword: direct?.active ? direct.mustChangePassword : payload.mustChangePassword,
      ...(direct?.grants ? {
        employeeId: direct.employeeId,
        ...postSession(direct.grants, payload.storeId, direct.mustChangePassword)
      } : {})
    };
  }
}
