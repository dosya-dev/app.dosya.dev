import { describe, it, expect } from 'vitest';
import { linkNeedsPassword } from './share-password-policy';

describe('linkNeedsPassword', () => {
  it('is true for a live link with no password while the workspace forces one', () => {
    expect(linkNeedsPassword({ is_password_protected: 0, status: 'active' }, true)).toBe(true);
    expect(linkNeedsPassword({ is_password_protected: 0, status: 'expiring' }, true)).toBe(true);
  });
  it('is false with a password, with the setting off, or for a dead link', () => {
    expect(linkNeedsPassword({ is_password_protected: 1, status: 'active' }, true)).toBe(false);
    expect(linkNeedsPassword({ is_password_protected: 0, status: 'active' }, false)).toBe(false);
    expect(linkNeedsPassword({ is_password_protected: 0, status: 'revoked' }, true)).toBe(false);
    expect(linkNeedsPassword({ is_password_protected: 0, status: 'expired' }, true)).toBe(false);
  });
});
