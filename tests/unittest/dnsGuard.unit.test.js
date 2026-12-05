import { describe, it, expect } from 'vitest';
import { isPrivateAddress, assertResolvesPublic } from '../../services/research/dnsGuard.ts';

describe('dnsGuard — SSRF DNS-pin', () => {
  describe('isPrivateAddress (pure)', () => {
    const PRIVATE = [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254', // cloud metadata
      '100.64.0.1', // CGNAT
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fe80::1',
      'fc00::1',
      'fd12:3456::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1', // IPv4-mapped loopback/private
      'not-an-ip',
      '', // malformed → deny (fail-closed)
    ];
    const PUBLIC = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'];

    it('flags private / loopback / link-local / reserved / malformed as private', () => {
      for (const ip of PRIVATE) expect(isPrivateAddress(ip), ip).toBe(true);
    });
    it('allows genuine public addresses', () => {
      for (const ip of PUBLIC) expect(isPrivateAddress(ip), ip).toBe(false);
    });
  });

  describe('assertResolvesPublic (injected resolver)', () => {
    const ok = async () => [{ address: '93.184.216.34', family: 4 }];
    const toMetadata = async () => [{ address: '169.254.169.254', family: 4 }];
    const mixed = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 }, // one bad → whole resolution rejected (fail-closed)
    ];
    const empty = async () => [];
    const fails = async () => {
      throw new Error('ENOTFOUND');
    };

    it('passes when every resolved address is public', async () => {
      await expect(assertResolvesPublic('example.com', ok)).resolves.toHaveLength(1);
    });
    it('rejects a host resolving to the cloud-metadata address (rebinding)', async () => {
      await expect(assertResolvesPublic('evil.example.com', toMetadata)).rejects.toThrow(
        /non-public/
      );
    });
    it('rejects when ANY address is private (round-robin fail-closed)', async () => {
      await expect(assertResolvesPublic('evil.example.com', mixed)).rejects.toThrow(/non-public/);
    });
    it('rejects a host that does not resolve', async () => {
      await expect(assertResolvesPublic('nope.example.com', empty)).rejects.toThrow(
        /does not resolve/
      );
      await expect(assertResolvesPublic('nope.example.com', fails)).rejects.toThrow(
        /does not resolve/
      );
    });
  });
});
