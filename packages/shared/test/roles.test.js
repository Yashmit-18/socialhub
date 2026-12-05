import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  ROLES,
  canAssignRole,
  canManageMember,
  hasFullAccountAccess,
  hasPermission,
  outranks,
  permissionsForRole,
} from '../src/index.js';

describe('RBAC matrix', () => {
  it('grants owners every permission', () => {
    for (const permission of Object.values(PERMISSIONS)) {
      expect(hasPermission(ROLES.OWNER, permission)).toBe(true);
    }
  });

  it('reserves deletion and ownership transfer for owners', () => {
    for (const role of [ROLES.ADMIN, ROLES.EDITOR, ROLES.VIEWER]) {
      expect(hasPermission(role, PERMISSIONS.WORKSPACE_DELETE)).toBe(false);
      expect(hasPermission(role, PERMISSIONS.WORKSPACE_TRANSFER_OWNERSHIP)).toBe(false);
    }
  });

  it('lets admins manage the team and social connections', () => {
    expect(hasPermission(ROLES.ADMIN, PERMISSIONS.MEMBERS_INVITE)).toBe(true);
    expect(hasPermission(ROLES.ADMIN, PERMISSIONS.MEMBERS_MANAGE)).toBe(true);
    expect(hasPermission(ROLES.ADMIN, PERMISSIONS.SOCIAL_CONNECTIONS_MANAGE)).toBe(true);
    expect(hasPermission(ROLES.ADMIN, PERMISSIONS.ACTIVITY_READ)).toBe(true);
  });

  it('lets editors publish but not manage people or connections', () => {
    expect(hasPermission(ROLES.EDITOR, PERMISSIONS.CONTENT_CREATE)).toBe(true);
    expect(hasPermission(ROLES.EDITOR, PERMISSIONS.CONTENT_PUBLISH)).toBe(true);
    expect(hasPermission(ROLES.EDITOR, PERMISSIONS.MEMBERS_INVITE)).toBe(false);
    expect(hasPermission(ROLES.EDITOR, PERMISSIONS.SOCIAL_CONNECTIONS_MANAGE)).toBe(false);
    expect(hasPermission(ROLES.EDITOR, PERMISSIONS.ACTIVITY_READ)).toBe(false);
  });

  it('keeps viewers read-only', () => {
    const writes = permissionsForRole(ROLES.VIEWER).filter((p) => !p.endsWith(':read'));
    expect(writes).toEqual([]);
  });

  it('returns no permissions for unknown roles', () => {
    expect(permissionsForRole('ROOT')).toEqual([]);
    expect(hasPermission(undefined, PERMISSIONS.WORKSPACE_READ)).toBe(false);
  });

  it('orders roles by rank', () => {
    expect(outranks(ROLES.OWNER, ROLES.ADMIN)).toBe(true);
    expect(outranks(ROLES.ADMIN, ROLES.ADMIN)).toBe(false);
    expect(outranks(ROLES.VIEWER, ROLES.EDITOR)).toBe(false);
  });

  it('never allows OWNER to be assigned', () => {
    expect(canAssignRole(ROLES.OWNER, ROLES.OWNER)).toBe(false);
  });

  it('allows owners to assign admin, but admins only lower roles', () => {
    expect(canAssignRole(ROLES.OWNER, ROLES.ADMIN)).toBe(true);
    expect(canAssignRole(ROLES.ADMIN, ROLES.ADMIN)).toBe(false);
    expect(canAssignRole(ROLES.ADMIN, ROLES.EDITOR)).toBe(true);
    expect(canAssignRole(ROLES.ADMIN, ROLES.VIEWER)).toBe(true);
    expect(canAssignRole(ROLES.EDITOR, ROLES.VIEWER)).toBe(false);
  });

  it('only allows managing strictly lower-ranked members', () => {
    expect(canManageMember(ROLES.OWNER, ROLES.ADMIN)).toBe(true);
    expect(canManageMember(ROLES.ADMIN, ROLES.ADMIN)).toBe(false);
    expect(canManageMember(ROLES.ADMIN, ROLES.OWNER)).toBe(false);
    expect(canManageMember(ROLES.ADMIN, ROLES.EDITOR)).toBe(true);
    expect(canManageMember(ROLES.EDITOR, ROLES.VIEWER)).toBe(false);
  });

  it('gives full social account access only to owners and admins', () => {
    expect(hasFullAccountAccess(ROLES.OWNER)).toBe(true);
    expect(hasFullAccountAccess(ROLES.ADMIN)).toBe(true);
    expect(hasFullAccountAccess(ROLES.EDITOR)).toBe(false);
    expect(hasFullAccountAccess(ROLES.VIEWER)).toBe(false);
  });

  it('lets editors use AI but not manage providers or read usage', () => {
    expect(PERMISSIONS.AI_USE).toBe('ai:use');
    expect(PERMISSIONS.AI_PROVIDERS_MANAGE).toBe('ai_providers:manage');
    expect(PERMISSIONS.AI_USAGE_READ).toBe('ai_usage:read');

    expect(hasPermission(ROLES.EDITOR, PERMISSIONS.AI_USE)).toBe(true);
    expect(hasPermission(ROLES.EDITOR, PERMISSIONS.AI_PROVIDERS_MANAGE)).toBe(false);
    expect(hasPermission(ROLES.EDITOR, PERMISSIONS.AI_USAGE_READ)).toBe(false);

    // Keys and cost are for owners and admins, who hold all three.
    for (const role of [ROLES.OWNER, ROLES.ADMIN]) {
      expect(hasPermission(role, PERMISSIONS.AI_USE)).toBe(true);
      expect(hasPermission(role, PERMISSIONS.AI_PROVIDERS_MANAGE)).toBe(true);
      expect(hasPermission(role, PERMISSIONS.AI_USAGE_READ)).toBe(true);
    }
  });

  it('gives viewers no AI permission', () => {
    expect(permissionsForRole(ROLES.VIEWER).filter((p) => p.startsWith('ai'))).toEqual([]);
    expect(hasPermission(ROLES.VIEWER, PERMISSIONS.AI_USE)).toBe(false);
    expect(hasPermission(ROLES.VIEWER, PERMISSIONS.AI_PROVIDERS_MANAGE)).toBe(false);
    expect(hasPermission(ROLES.VIEWER, PERMISSIONS.AI_USAGE_READ)).toBe(false);
  });
});

describe('approval (memberCan)', () => {
  it('takes publishing away from editors only while the workspace requires approval', async () => {
    const { memberCan, memberPermissions, needsApproval } = await import('../src/index.js');
    const on = { approvalRequired: true };
    expect(needsApproval(ROLES.EDITOR, on)).toBe(true);
    expect(memberCan(ROLES.EDITOR, PERMISSIONS.CONTENT_PUBLISH, on)).toBe(false);
    expect(memberCan(ROLES.EDITOR, PERMISSIONS.CONTENT_CREATE, on)).toBe(true);
    expect(memberCan(ROLES.EDITOR, PERMISSIONS.CONTENT_PUBLISH, {})).toBe(true);
    expect(memberCan(ROLES.EDITOR, PERMISSIONS.CONTENT_PUBLISH, undefined)).toBe(true);
    for (const role of [ROLES.OWNER, ROLES.ADMIN]) {
      expect(needsApproval(role, on)).toBe(false);
      expect(memberCan(role, PERMISSIONS.CONTENT_PUBLISH, on)).toBe(true);
    }
    expect(memberCan(ROLES.VIEWER, PERMISSIONS.CONTENT_PUBLISH, {})).toBe(false);
    expect(memberPermissions(ROLES.EDITOR, on)).not.toContain(PERMISSIONS.CONTENT_PUBLISH);
    expect(memberPermissions(ROLES.EDITOR, {})).toEqual(permissionsForRole(ROLES.EDITOR));
  });
});
