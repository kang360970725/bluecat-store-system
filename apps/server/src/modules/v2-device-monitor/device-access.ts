import { createHash } from 'node:crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { CurrentUser } from '@bluecat/shared';

export const deviceOperatingStore = {
  deletedAt: null,
  status: 'OPERATING'
} as const;
export const DEVICE_OFFLINE_MS = 90_000;

export function requireDeviceAdmin(user: CurrentUser) {
  if (!user.roles.includes('super_admin'))
    throw new ForbiddenException('只有超级管理员可管理设备');
}

export function deviceCredentialHash(authorization?: string) {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(authorization ?? '')?.[1];
  if (!token) throw new UnauthorizedException('终端凭证无效');
  return hashDeviceCredential(token);
}

export function hashDeviceCredential(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
