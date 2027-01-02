import 'dotenv/config';
import { NextRequest } from 'next/server';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

const hoisted = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const val = hoisted.cookieJar.get(name);
      return val !== undefined ? { name, value: val } : undefined;
    },
    set: (name: string, value: string) => {
      hoisted.cookieJar.set(name, value);
    },
    delete: (name: string) => {
      hoisted.cookieJar.delete(name);
    },
    getAll: () =>
      Array.from(hoisted.cookieJar.entries()).map(([name, value]) => ({ name, value })),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '127.0.0.1', 'user-agent': 'Vitest/263SB' }),
}));

import { POST as registerPost } from '../app/api/auth/register/route';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as passwordPost } from '../app/api/auth/password/route';
import { GET as meGet } from '../app/api/auth/me/route';
import { GET as accountsGet } from '../app/api/accounting/accounts/route';
import { GET as adminUsersGet, POST as adminUsersPost } from '../app/api/admin/users/route';
import { PATCH as adminUserPatch } from '../app/api/admin/users/[id]/route';
import { POST as adminResetPasswordPost } from '../app/api/admin/users/[id]/reset-password/route';
import { POST as adminForceChangePost } from '../app/api/admin/users/[id]/force-password-change/route';
import { POST as adminActivatePost } from '../app/api/admin/users/[id]/activate/route';
import { POST as adminDeactivatePost } from '../app/api/admin/users/[id]/deactivate/route';
import { POST as adminRevokeSessionsPost } from '../app/api/admin/users/[id]/revoke-sessions/route';
import { GET as adminSecurityHistoryGet } from '../app/api/admin/users/[id]/security-history/route';
import { GET as adminAuditGet } from '../app/api/admin/audit/route';
import { hashPassword } from '../lib/auth';

const prisma = new PrismaClient();

function makeReq(urlPath: string, method = 'GET', body?: unknown): NextRequest {
  const fullUrl = urlPath.startsWith('http') ? urlPath : `http://localhost:3000${urlPath}`;
  return new NextRequest(fullUrl, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function loginAs(identifier: string, password: string, companyId?: string) {
  const res = await loginPost(makeReq('/api/auth/login', 'POST', { identifier, password, companyId }));
  const data = await res.json();
  return { status: res.status, data };
}

describe('Central Administrator Password & User Management Security Suite', () => {
  const suffix = Date.now().toString(36);
  const superAdminUsername = `superadm_${suffix}`;
  const superAdminEmail = `superadm_${suffix}@263smartbooks.co.zw`;
  const superAdminPassword = 'SuperAdmin@2027!';

  const compAOwnerUser = `compa_owner_${suffix}`;
  const compAOwnerPass = 'CompAOwner@2027!';
  const compBOwnerUser = `compb_owner_${suffix}`;
  const compBOwnerPass = 'CompBOwner@2027!';

  let companyAId = '';
  let companyBId = '';
  let superAdminUserId = '';
  let compAOwnerId = '';
  let compBOwnerId = '';
  let userAId = '';
  let userBId = '';
  let tempIssuedPassword = '';
  const createdCompanyIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    hoisted.cookieJar.clear();

    // Register Company A & verify owner
    const regA = await registerPost(
      makeReq('/api/auth/register', 'POST', {
        companyName: `Alpha Print ${suffix}`,
        fullName: 'Alpha Admin',
        username: compAOwnerUser,
        email: `${compAOwnerUser}@alpha.co.zw`,
        password: compAOwnerPass,
        baseCurrencyCode: 'USD',
      })
    );
    const bodyA = await regA.json();
    expect(regA.status).toBe(201);
    companyAId = bodyA.companyId;
    compAOwnerId = bodyA.user.id;
    createdCompanyIds.push(companyAId);
    createdUserIds.push(compAOwnerId);
    await prisma.user.update({
      where: { id: compAOwnerId },
      data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null },
    });

    // Register Company B & verify owner
    const regB = await registerPost(
      makeReq('/api/auth/register', 'POST', {
        companyName: `Beta Motors ${suffix}`,
        fullName: 'Beta Admin',
        username: compBOwnerUser,
        email: `${compBOwnerUser}@beta.co.zw`,
        password: compBOwnerPass,
        baseCurrencyCode: 'USD',
      })
    );
    const bodyB = await regB.json();
    expect(regB.status).toBe(201);
    companyBId = bodyB.companyId;
    compBOwnerId = bodyB.user.id;
    createdCompanyIds.push(companyBId);
    createdUserIds.push(compBOwnerId);
    await prisma.user.update({
      where: { id: compBOwnerId },
      data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null },
    });

    // Create dedicated Platform Super Administrator backed by PlatformAdmin table
    const superHash = await hashPassword(superAdminPassword);
    expect(superHash.startsWith('$argon2id$')).toBe(true);

    const superUser = await prisma.user.create({
      data: {
        username: superAdminUsername,
        email: superAdminEmail,
        phone: '+263717761048',
        name: 'Platform Super Admin',
        passwordHash: superHash,
        isActive: true,
        loginEnabled: true,
        emailVerifiedAt: new Date(),
        passwordChangedAt: new Date(),
      },
    });
    superAdminUserId = superUser.id;
    createdUserIds.push(superAdminUserId);

    await prisma.platformAdmin.create({
      data: {
        userId: superAdminUserId,
        role: 'SUPER_ADMIN',
        isActive: true,
      },
    });

    // Attach default membership on Company A for login context convenience
    await prisma.companyUser.create({
      data: {
        companyId: companyAId,
        userId: superAdminUserId,
        role: 'SYSTEM_ADMIN',
        permissions: {},
        isDefault: true,
      },
    });
  }, 45_000);

  afterAll(async () => {
    for (const cid of createdCompanyIds) {
      await prisma.securityAuditLog.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.loginAttempt.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.userSession.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.journalLine.deleteMany({ where: { journalEntry: { companyId: cid } } }).catch(() => {});
      await prisma.journalEntry.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.stockLevel.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.product.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.bankAccount.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.fiscalPeriod.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.account.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.companyUser.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.company.delete({ where: { id: cid } }).catch(() => {});
    }
    for (const uid of createdUserIds) {
      await prisma.securityAuditLog.deleteMany({ where: { OR: [{ actorUserId: uid }, { targetUserId: uid }] } }).catch(() => {});
      await prisma.passwordHistory.deleteMany({ where: { userId: uid } }).catch(() => {});
      await prisma.passwordResetToken.deleteMany({ where: { userId: uid } }).catch(() => {});
      await prisma.platformAdmin.deleteMany({ where: { userId: uid } }).catch(() => {});
      await prisma.userSession.deleteMany({ where: { userId: uid } }).catch(() => {});
      await prisma.user.delete({ where: { id: uid } }).catch(() => {});
    }
    await prisma.$disconnect();
  }, 30_000);

  it('1-6. Super Admin creates/resets user in Company A -> revokes active session -> forces password change -> rejects old & reused passwords', async () => {
    // Super Admin logs in
    const saLogin = await loginAs(superAdminUsername, superAdminPassword, companyAId);
    expect(saLogin.status).toBe(200);

    // Super Admin creates staff user in Company A with Argon2id initial password
    const userInitialPwd = 'AlphaInitial@2027!';
    const createA = await adminUsersPost(
      makeReq('/api/admin/users', 'POST', {
        name: 'Tinashe Alpha Cashier',
        username: `tinashe_${suffix}`,
        email: `tinashe_${suffix}@alpha.co.zw`,
        phone: '+263772111222',
        password: userInitialPwd,
        companyId: companyAId,
        role: 'ACCOUNTANT',
      })
    );
    expect(createA.status).toBe(201);
    const createdABody = await createA.json();
    userAId = createdABody.user.id;
    createdUserIds.push(userAId);

    // Create a user in Company B as well
    const createB = await adminUsersPost(
      makeReq('/api/admin/users', 'POST', {
        name: 'Rudo Beta Clerk',
        username: `rudo_${suffix}`,
        email: `rudo_${suffix}@beta.co.zw`,
        password: 'BetaInitial@2027!',
        companyId: companyBId,
        role: 'SALESPERSON',
      })
    );
    expect(createB.status).toBe(201);
    userBId = (await createB.json()).user.id;
    createdUserIds.push(userBId);

    // User A signs in -> capture their live session cookie before reset
    const uLogin1 = await loginAs(`tinashe_${suffix}`, userInitialPwd, companyAId);
    expect(uLogin1.status).toBe(200);
    const userASessionCookieBeforeReset = hoisted.cookieJar.get('sb263_session')!;
    expect(userASessionCookieBeforeReset).toBeTruthy();

    // Super Admin signs back in and resets User A password (TEMP_PASSWORD mode)
    await loginAs(superAdminUsername, superAdminPassword, companyAId);
    const resetRes = await adminResetPasswordPost(
      makeReq(`/api/admin/users/${userAId}/reset-password`, 'POST', {
        mode: 'TEMP_PASSWORD',
        forceChangeOnLogin: true,
        revokeSessions: true,
      }),
      { params: Promise.resolve({ id: userAId }) }
    );
    expect(resetRes.status).toBe(200);
    const resetJson = await resetRes.json();
    expect(resetJson.temporaryPasswordOnce).toBeTruthy();
    expect(resetJson.mustChangePassword).toBe(true);
    expect(resetJson.sessionsRevoked).toBeGreaterThanOrEqual(1);
    tempIssuedPassword = resetJson.temporaryPasswordOnce;

    // Verify User A's database hash is Argon2id & never plaintext
    const dbUserA = await prisma.user.findUniqueOrThrow({ where: { id: userAId } });
    expect(dbUserA.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(dbUserA.passwordHash).not.toContain(tempIssuedPassword);

    // Test 6: Old session cookie from BEFORE reset is IMMEDIATELY rejected (401)
    hoisted.cookieJar.set('sb263_session', userASessionCookieBeforeReset);
    const staleMe = await meGet();
    expect(staleMe.status).toBe(401);
    const staleAcct = await accountsGet(makeReq('/api/accounting/accounts'));
    expect(staleAcct.status).toBe(401);

    // Test 4: Old password is rejected
    const oldPwdTry = await loginAs(`tinashe_${suffix}`, userInitialPwd, companyAId);
    expect(oldPwdTry.status).toBe(401);

    // Test 2 & 3: User A logs in with temporary password -> blocked by mustChangePassword until changed
    const tempLogin = await loginAs(`tinashe_${suffix}`, tempIssuedPassword, companyAId);
    expect(tempLogin.status).toBe(200);
    expect(tempLogin.data.user.mustChangePassword).toBe(true);

    const blockedUntilChanged = await accountsGet(makeReq('/api/accounting/accounts'));
    expect(blockedUntilChanged.status).toBe(403);

    // Test 4 (History): Trying to reuse initial or temp password is rejected
    const reuseRes = await passwordPost(
      makeReq('/api/auth/password', 'POST', {
        action: 'CHANGE_PASSWORD',
        currentPassword: tempIssuedPassword,
        newPassword: userInitialPwd,
      })
    );
    expect(reuseRes.status).toBe(400);

    // Test 5: Setting a strong fresh password clears mustChangePassword & restores access
    const brandNewPwd = 'AlphaBrandNew#2027!';
    const changeOk = await passwordPost(
      makeReq('/api/auth/password', 'POST', {
        action: 'CHANGE_PASSWORD',
        currentPassword: tempIssuedPassword,
        newPassword: brandNewPwd,
      })
    );
    expect(changeOk.status).toBe(200);

    const freshLogin = await loginAs(`tinashe_${suffix}`, brandNewPwd, companyAId);
    expect(freshLogin.status).toBe(200);
    expect(freshLogin.data.user.mustChangePassword).toBe(false);
    const acctAfterChange = await accountsGet(makeReq('/api/accounting/accounts'));
    expect(acctAfterChange.status).toBe(200);
  }, 20_000);

  it('7 & 8. Enforces Company A vs Company B isolation while Super Admin manages both & attaches multi-company access cleanly', async () => {
    // Log in as Company A Owner (NOT platform Super Admin)
    const ownerALogin = await loginAs(compAOwnerUser, compAOwnerPass, companyAId);
    expect(ownerALogin.status).toBe(200);

    // Company A admin MUST NOT see Company B users
    const compAListRes = await adminUsersGet(makeReq(`/api/admin/users?companyId=${companyBId}`));
    expect(compAListRes.status).toBe(403);

    // Company A admin CANNOT reset Company B user's password
    const crossResetRes = await adminResetPasswordPost(
      makeReq(`/api/admin/users/${userBId}/reset-password`, 'POST', { mode: 'TEMP_PASSWORD' }),
      { params: Promise.resolve({ id: userBId }) }
    );
    expect(crossResetRes.status).toBe(403);

    // Company A admin CANNOT deactivate Company B user or revoke Company B sessions
    const crossDeact = await adminDeactivatePost(
      makeReq(`/api/admin/users/${userBId}/deactivate`, 'POST', {}),
      { params: Promise.resolve({ id: userBId }) }
    );
    expect(crossDeact.status).toBe(403);

    // Super Admin CAN view both companies, search by username/phone/company, and manage Company B
    await loginAs(superAdminUsername, superAdminPassword, companyAId);
    const allDashRes = await adminUsersGet(makeReq(`/api/admin/users?q=${suffix}`));
    expect(allDashRes.status).toBe(200);
    const allDash = await allDashRes.json();
    expect(allDash.scope).toBe('SUPER_ADMIN_PLATFORM');
    expect(allDash.metrics.totalCompanies).toBeGreaterThanOrEqual(2);
    expect(allDash.users.some((u: { id: string }) => u.id === userAId)).toBe(true);
    expect(allDash.users.some((u: { id: string }) => u.id === userBId)).toBe(true);

    // Ensure no sensitive secrets are leaked in GET /api/admin/users JSON
    const serialized = JSON.stringify(allDash);
    expect(serialized).not.toContain('passwordHash');
    expect(serialized).not.toContain('$argon2id$');
    expect(serialized).not.toContain('credentialVaultEncrypted');

    // Super Admin attaches Company B access to existing User A WITHOUT creating a duplicate User row
    const attachMultiRes = await adminUsersPost(
      makeReq('/api/admin/users', 'POST', {
        name: 'Tinashe Alpha Cashier',
        username: `tinashe_${suffix}`,
        email: `tinashe_${suffix}@alpha.co.zw`,
        companyAccesses: [{ companyId: companyBId, role: 'SALES_MANAGER' }],
      })
    );
    expect(attachMultiRes.status).toBe(200);
    const attachData = await attachMultiRes.json();
    expect(attachData.attachedExistingIdentity).toBe(true);
    expect(attachData.user.id).toBe(userAId);

    const membershipsA = await prisma.companyUser.findMany({ where: { userId: userAId } });
    expect(membershipsA.map((m) => m.companyId).sort()).toEqual([companyAId, companyBId].sort());

    // Super Admin resets Company B user via Reset Link, revokes sessions, and forces password change
    const resetLinkRes = await adminResetPasswordPost(
      makeReq(`/api/admin/users/${userBId}/reset-password`, 'POST', {
        mode: 'RESET_LINK',
        expiryMinutes: 15,
        revokeSessions: true,
        sendEmail: false,
      }),
      { params: Promise.resolve({ id: userBId }) }
    );
    expect(resetLinkRes.status).toBe(200);
    const linkJson = await resetLinkRes.json();
    expect(linkJson.mode).toBe('RESET_LINK');
    expect(linkJson.resetTokenOnce).toBeTruthy();

    const forceRes = await adminForceChangePost(
      makeReq(`/api/admin/users/${userBId}/force-password-change`, 'POST', {}),
      { params: Promise.resolve({ id: userBId }) }
    );
    expect(forceRes.status).toBe(200);
  }, 20_000);

  it('9 & 10. Suspended users cannot log in, revoked sessions block API access, and SecurityAuditLog records full non-sensitive trail', async () => {
    // Log in as User A first & capture active session cookie
    const userALogin = await loginAs(`tinashe_${suffix}`, 'AlphaBrandNew#2027!', companyAId);
    expect(userALogin.status).toBe(200);
    const liveCookie = hoisted.cookieJar.get('sb263_session')!;

    // Super Admin suspends/deactivates User A
    await loginAs(superAdminUsername, superAdminPassword, companyAId);
    const deactRes = await adminDeactivatePost(
      makeReq(`/api/admin/users/${userAId}/deactivate`, 'POST', {
        suspendDays: 5,
        reason: 'Policy review suspension',
      }),
      { params: Promise.resolve({ id: userAId }) }
    );
    expect(deactRes.status).toBe(200);

    // Existing live session cookie is immediately blocked
    hoisted.cookieJar.set('sb263_session', liveCookie);
    expect((await accountsGet(makeReq('/api/accounting/accounts'))).status).toBe(401);

    // Login attempt while suspended is rejected with 403
    const suspendedLogin = await loginAs(`tinashe_${suffix}`, 'AlphaBrandNew#2027!', companyAId);
    expect(suspendedLogin.status).toBe(403);

    // Super Admin re-activates User A -> User A can log in again & revoking sessions explicitly works
    await loginAs(superAdminUsername, superAdminPassword, companyAId);
    const actRes = await adminActivatePost(
      makeReq(`/api/admin/users/${userAId}/activate`, 'POST', {}),
      { params: Promise.resolve({ id: userAId }) }
    );
    expect(actRes.status).toBe(200);

    const rolePatch = await adminUserPatch(
      makeReq(`/api/admin/users/${userAId}`, 'PATCH', {
        companyId: companyAId,
        role: 'FINANCE_MANAGER',
        phone: '+263772999888',
      }),
      { params: Promise.resolve({ id: userAId }) }
    );
    expect(rolePatch.status).toBe(200);

    const revokeRes = await adminRevokeSessionsPost(
      makeReq(`/api/admin/users/${userAId}/revoke-sessions`, 'POST', { reason: 'Audit test revoke' }),
      { params: Promise.resolve({ id: userAId }) }
    );
    expect(revokeRes.status).toBe(200);

    // Check Security History for User A
    const histRes = await adminSecurityHistoryGet(
      makeReq(`/api/admin/users/${userAId}/security-history`),
      { params: Promise.resolve({ id: userAId }) }
    );
    expect(histRes.status).toBe(200);
    const hist = await histRes.json();
    expect(hist.passwordChangeHistory.length).toBeGreaterThanOrEqual(3);
    expect(hist.loginAttempts.length).toBeGreaterThanOrEqual(3);
    expect(hist.auditLogs.length).toBeGreaterThanOrEqual(3);

    // Check searchable SecurityAuditLog endpoint & verify NO secrets leak
    const auditRes = await adminAuditGet(makeReq(`/api/admin/audit?q=tinashe_${suffix}`));
    expect(auditRes.status).toBe(200);
    const auditBody = await auditRes.json();
    expect(auditBody.logs.length).toBeGreaterThanOrEqual(4);
    const auditText = JSON.stringify(auditBody);
    expect(auditText).not.toContain('AlphaBrandNew#2027!');
    expect(auditText).not.toContain(tempIssuedPassword);
    expect(auditText).not.toContain('$argon2id$');
  }, 20_000);
});
