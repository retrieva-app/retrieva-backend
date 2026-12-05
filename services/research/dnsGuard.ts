/**
 * DNS-pin SSRF defence-in-depth (ADR-0003) — the IN-PROCESS replacement for the cluster egress
 * netpol that used to mitigate DNS-rebinding (an allow-listed name resolving to a PRIVATE IP).
 *
 * `urlGuard.ts` stays pure (no network) and blocks IP-literal hosts + off-allow-list hosts. This
 * module adds the network-time half: before/while connecting, resolve the host and REJECT if any
 * resolved address is private / loopback / link-local / ULA / reserved — and PIN the connection to a
 * validated address via an undici dispatcher whose connect `lookup` re-validates, so the socket can
 * only reach an address we checked (closes the check-vs-connect TOCTOU window).
 */
import { Agent } from 'undici';
import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';

export type LookupAllFn = (
  host: string,
) => Promise<Array<{ address: string; family: number }>>;

// Non-public IPv4 blocks as [firstOctet, secondOctetLo, secondOctetHi].
const PRIVATE_V4_BLOCKS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 255], // 0.0.0.0/8 this-network
  [10, 0, 255], // 10/8 private
  [127, 0, 255], // loopback
  [169, 254, 254], // link-local 169.254/16 (incl. 169.254.169.254 cloud metadata)
  [172, 16, 31], // 172.16/12 private
  [192, 168, 168], // 192.168/16 private
  [100, 64, 127], // CGNAT 100.64/10
];

function isPrivateV4(ip: string): boolean {
  const o = ip.split('.').map(Number);
  if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true; // malformed → deny
  const [a, b] = o;
  if (a >= 224) return true; // multicast + reserved (224–255)
  return PRIVATE_V4_BLOCKS.some(([x, lo, hi]) => a === x && b >= lo && b <= hi);
}

function isPrivateV6(ip: string): boolean {
  let s = ip.toLowerCase();
  // IPv4-mapped / -compatible (::ffff:a.b.c.d) → judge the embedded v4.
  const mapped = s.match(/::(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return isPrivateV4(mapped[1]);
  if (s === '::1' || s === '::') return true; // loopback / unspecified
  const head = s.split(':')[0];
  if (head.startsWith('fc') || head.startsWith('fd')) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(head)) return true; // link-local fe80::/10
  return false;
}

/** PURE: is this IP in a private / loopback / link-local / reserved range? Unknown shape → deny (fail-closed). */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return isPrivateV4(ip);
  if (v === 6) return isPrivateV6(ip);
  return true; // not a parseable IP → deny
}

const defaultLookupAll: LookupAllFn = (host) =>
  new Promise((resolve, reject) => {
    dnsLookup(host, { all: true }, (err, addresses) =>
      err ? reject(err) : resolve(addresses as Array<{ address: string; family: number }>),
    );
  });

/**
 * Resolve `host` and throw `reason` if ANY resolved address is non-public (fail-closed). Returns the
 * validated addresses. `lookupAll` is injectable for tests. Throws a plain Error carrying `.reason`.
 */
export async function assertResolvesPublic(
  host: string,
  lookupAll: LookupAllFn = defaultLookupAll,
): Promise<Array<{ address: string; family: number }>> {
  let addrs: Array<{ address: string; family: number }>;
  try {
    addrs = await lookupAll(host);
  } catch {
    throw Object.assign(new Error('host does not resolve'), { reason: 'host does not resolve' });
  }
  if (!addrs.length) throw Object.assign(new Error('host does not resolve'), { reason: 'host does not resolve' });
  const bad = addrs.find((a) => isPrivateAddress(a.address));
  if (bad) {
    const reason = `host resolves to a non-public address (${bad.address}) — blocked (SSRF DNS-pin)`;
    throw Object.assign(new Error(reason), { reason });
  }
  return addrs;
}

/**
 * An undici dispatcher that PINS every connection to a re-validated public address: its connect
 * `lookup` resolves, rejects on any private address, and hands the socket only validated IPs — so even
 * if DNS flips after an earlier check, the connection itself can never reach a private host.
 */
export function pinnedPublicDispatcher(): Agent {
  return new Agent({
    connect: {
      lookup: (hostname, options, callback) => {
        dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
          if (err) return callback(err, '', 4);
          const list = (Array.isArray(addresses) ? addresses : [addresses]) as Array<{
            address: string;
            family: number;
          }>;
          const bad = list.find((a) => isPrivateAddress(a.address));
          if (bad) {
            return callback(
              new Error(`blocked non-public address ${bad.address} (SSRF DNS-pin)`),
              '',
              4,
            );
          }
          if (options && (options as { all?: boolean }).all) return callback(null, list as never);
          return callback(null, list[0].address, list[0].family);
        });
      },
    },
  });
}
