import { describe, it, expect } from 'vitest';
import { isRawHostingOriginHostname, normalizeWebsiteUrl } from './url.js';

describe('url helpers', () => {
  it('normalizes valid HTTPS company URLs', () => {
    const result = normalizeWebsiteUrl('https://CRM.NetBounce.com/dashboard?tab=1');
    expect(result).toEqual({
      canonicalUrl: 'https://crm.netbounce.com',
      hostname: 'crm.netbounce.com',
      origin: 'https://crm.netbounce.com',
    });
  });

  it('rejects private IP, localhost, HTTP, and credentialed URLs', () => {
    expect(() => normalizeWebsiteUrl('http://crm.netbounce.com')).toThrow();
    expect(() => normalizeWebsiteUrl('https://localhost:3000')).toThrow();
    expect(() => normalizeWebsiteUrl('https://127.0.0.1')).toThrow();
    expect(() => normalizeWebsiteUrl('https://user:pass@crm.netbounce.com')).toThrow();
  });

  it('detects raw Vercel and AWS origin domains', () => {
    expect(isRawHostingOriginHostname('nb-crm.vercel.app')).toBe(true);
    expect(isRawHostingOriginHostname('d1234.cloudfront.net')).toBe(true);
    expect(isRawHostingOriginHostname('alb-123.us-east-1.elb.amazonaws.com')).toBe(true);
    expect(isRawHostingOriginHostname('crm.netbounce.com')).toBe(false);
  });
});
