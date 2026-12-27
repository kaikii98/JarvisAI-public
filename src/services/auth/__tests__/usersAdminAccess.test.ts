import {
  canUserAccessAdmin,
  DEFAULT_JARVISHUB_URL,
  formatAdminRoleLabel,
  type AuthUser,
} from '@/services/auth/authClient';

describe('JarvisHub admin access & URL alignment', () => {
  it('uses https://api.trumpcard.cn as default JarvisHub URL', () => {
    expect(DEFAULT_JARVISHUB_URL).toBe('https://api.trumpcard.cn');
  });

  it('grants admin access for super_admin and ops_admin or explicit canAccessAdmin', () => {
    const superAdmin: AuthUser = {
      id: 'u1',
      name: 'Super',
      email: 'super@example.com',
      role: 'owner',
      canAccessAdmin: true,
      adminRole: 'super_admin',
      createdAt: '2026-01-01T00:00:00Z',
    };
    const opsAdmin: AuthUser = {
      id: 'u2',
      name: 'Ops',
      email: 'ops@example.com',
      role: 'admin',
      canAccessAdmin: true,
      adminRole: 'ops_admin',
      createdAt: '2026-01-01T00:00:00Z',
    };
    const member: AuthUser = {
      id: 'u3',
      name: 'Member',
      email: 'm@example.com',
      role: 'member',
      canAccessAdmin: false,
      adminRole: 'member',
      createdAt: '2026-01-01T00:00:00Z',
    };

    expect(canUserAccessAdmin(superAdmin)).toBe(true);
    expect(canUserAccessAdmin(opsAdmin)).toBe(true);
    expect(canUserAccessAdmin(member)).toBe(false);
    expect(canUserAccessAdmin(null)).toBe(false);
    expect(formatAdminRoleLabel('super_admin')).toContain('super_admin');
    expect(formatAdminRoleLabel('ops_admin')).toContain('ops_admin');
  });
});
