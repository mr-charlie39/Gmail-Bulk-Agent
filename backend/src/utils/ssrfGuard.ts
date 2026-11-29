import dns from 'dns';
import net from 'net';
import type { LookupAddress, LookupAllOptions } from 'dns';

export const ALLOWED_SMTP_PORTS = [25, 465, 587, 2525] as const;
export const ALLOWED_IMAP_PORTS = [143, 993] as const;

export const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
export const SMTP_GREETING_TIMEOUT_MS = 10_000;
export const SMTP_SOCKET_TIMEOUT_MS = 20_000;

export type DnsLookupFn = (
  hostname: string,
  options: LookupAllOptions
) => Promise<LookupAddress[]>;

const defaultDnsLookup: DnsLookupFn = async (hostname, options) => {
  return dns.promises.lookup(hostname, options);
};

export class SsrfGuardError extends Error {
  public readonly statusCode = 400;
  public readonly code = 'SSRF_BLOCKED';

  constructor(message: string) {
    super(message);
    this.name = 'SsrfGuardError';
  }
}

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = (value << 8) | num;
  }
  return value >>> 0;
}

function ipv4InCidr(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const baseInt = parseIpv4ToInt(baseIp);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

const BLOCKED_IPV4_CIDRS: Array<[string, number, string]> = [
  ['0.0.0.0', 8, 'unspecified network'],
  ['10.0.0.0', 8, 'private RFC1918 network'],
  ['100.64.0.0', 10, 'CGNAT RFC6598 network'],
  ['127.0.0.0', 8, 'loopback address'],
  ['169.254.0.0', 16, 'link-local / cloud metadata address'],
  ['172.16.0.0', 12, 'private RFC1918 network'],
  ['192.0.0.0', 24, 'IETF protocol assignment'],
  ['192.0.2.0', 24, 'TEST-NET-1'],
  ['192.88.99.0', 24, '6to4 relay anycast'],
  ['192.168.0.0', 16, 'private RFC1918 network'],
  ['198.18.0.0', 15, 'benchmarking network'],
  ['198.51.100.0', 24, 'TEST-NET-2'],
  ['203.0.113.0', 24, 'TEST-NET-3'],
  ['224.0.0.0', 4, 'multicast network'],
  ['240.0.0.0', 4, 'reserved / broadcast network'],
];

export function isBlockedIpv4(ip: string): string | null {
  const ipInt = parseIpv4ToInt(ip);
  if (ipInt === null) return 'invalid IPv4 address';
  for (const [base, prefix, label] of BLOCKED_IPV4_CIDRS) {
    if (ipv4InCidr(ipInt, base, prefix)) {
      return label;
    }
  }
  return null;
}

/**
 * Expands a valid IPv6 address (without zone ID) into 8 16-bit integer groups.
 * Handles IPv4-embedded suffixes such as ::ffff:127.0.0.1.
 */
function expandIpv6(rawIp: string): number[] | null {
  const withoutZone = rawIp.split('%')[0].toLowerCase();
  if (!net.isIPv6(withoutZone)) return null;

  // Handle embedded IPv4 in the last 32 bits (e.g. ::ffff:127.0.0.1)
  let ip = withoutZone;
  const lastColon = ip.lastIndexOf(':');
  const tail = lastColon >= 0 ? ip.slice(lastColon + 1) : '';
  if (tail.includes('.')) {
    const ipv4Int = parseIpv4ToInt(tail);
    if (ipv4Int === null) return null;
    const hi = ((ipv4Int >>> 16) & 0xffff).toString(16);
    const lo = (ipv4Int & 0xffff).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(parseInt(token, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parseGroups(halves[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseGroups(halves[0]);
  const right = parseGroups(halves[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array(missing).fill(0), ...right];
}

export function isBlockedIpv6(rawIp: string): string | null {
  const groups = expandIpv6(rawIp);
  if (!groups) return 'invalid IPv6 address';

  const isAllZeroPrefix = (count: number) => groups.slice(0, count).every((g) => g === 0);

  // ::/128 unspecified
  if (isAllZeroPrefix(8)) return 'unspecified IPv6 address';

  // ::1/128 loopback
  if (isAllZeroPrefix(7) && groups[7] === 1) return 'IPv6 loopback address';

  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (isAllZeroPrefix(5) && groups[5] === 0xffff) {
    const ipv4 = `${(groups[6] >>> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >>> 8) & 0xff}.${groups[7] & 0xff}`;
    const v4Reason = isBlockedIpv4(ipv4);
    return v4Reason ? `IPv4-mapped ${v4Reason}` : null;
  }

  // ::/96 IPv4-compatible IPv6 (deprecated)
  if (isAllZeroPrefix(6)) {
    const ipv4 = `${(groups[6] >>> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >>> 8) & 0xff}.${groups[7] & 0xff}`;
    return isBlockedIpv4(ipv4) ? 'IPv4-compatible blocked IPv6 address' : 'deprecated IPv4-compatible IPv6 address';
  }

  // 64:ff9b::/96 (NAT64) and 64:ff9b:1::/48 (local-use NAT64)
  if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
    return 'NAT64 reserved IPv6 address';
  }

  // 100::/64 discard-only
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) {
    return 'discard-only IPv6 address';
  }

  // fc00::/7 unique local addresses (includes fd00::/8 and AWS fd00:ec2::254 metadata)
  if ((groups[0] & 0xfe00) === 0xfc00) {
    return 'unique-local / private IPv6 address';
  }

  // fe80::/10 link-local
  if ((groups[0] & 0xffc0) === 0xfe80) {
    return 'link-local IPv6 address';
  }

  // fec0::/10 deprecated site-local
  if ((groups[0] & 0xffc0) === 0xfec0) {
    return 'site-local IPv6 address';
  }

  // ff00::/8 multicast
  if ((groups[0] & 0xff00) === 0xff00) {
    return 'multicast IPv6 address';
  }

  // 2001:db8::/32 documentation
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) {
    return 'documentation IPv6 address';
  }

  // 2002::/16 6to4 embedded IPv4
  if (groups[0] === 0x2002) {
    const ipv4 = `${(groups[1] >>> 8) & 0xff}.${groups[1] & 0xff}.${(groups[2] >>> 8) & 0xff}.${groups[2] & 0xff}`;
    const v4Reason = isBlockedIpv4(ipv4);
    if (v4Reason) return `6to4 ${v4Reason}`;
  }

  return null;
}

export function getBlockedIpReason(ip: string): string | null {
  const clean = ip.trim().replace(/^\[|\]$/g, '');
  if (net.isIPv4(clean)) {
    return isBlockedIpv4(clean);
  }
  if (net.isIPv6(clean)) {
    return isBlockedIpv6(clean);
  }
  return 'unrecognized IP format';
}

export function normalizeAndValidateHostname(rawHost: string): string {
  const trimmed = rawHost.trim().replace(/^\[|\]$/g, '');
  if (!trimmed || trimmed.length > 253) {
    throw new SsrfGuardError('Invalid mail server hostname.');
  }
  if (/[\s/\\@?#]/.test(trimmed)) {
    throw new SsrfGuardError('Mail server hostname contains invalid characters.');
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    throw new SsrfGuardError(`Blocked internal hostname: ${trimmed}`);
  }
  return trimmed;
}

export interface ValidatedTarget {
  host: string;
  port: number;
  resolvedAddresses: LookupAddress[];
}

export async function assertSafeMailTarget(
  rawHost: string,
  port: number,
  allowedPorts: readonly number[] = ALLOWED_SMTP_PORTS,
  lookupFn: DnsLookupFn = defaultDnsLookup
): Promise<ValidatedTarget> {
  if (!Number.isInteger(port) || !allowedPorts.includes(port)) {
    throw new SsrfGuardError(
      `Port ${port} is not allowed. Permitted ports: ${allowedPorts.join(', ')}.`
    );
  }

  const host = normalizeAndValidateHostname(rawHost);

  const ipVersion = net.isIP(host);
  if (ipVersion !== 0) {
    const reason = getBlockedIpReason(host);
    if (reason) {
      throw new SsrfGuardError(`Connection to ${host} blocked (${reason}).`);
    }
    return {
      host,
      port,
      resolvedAddresses: [{ address: host, family: ipVersion }],
    };
  }

  let addresses: LookupAddress[];
  try {
    addresses = await lookupFn(host, { all: true, verbatim: true });
  } catch (err: any) {
    throw new SsrfGuardError(`DNS resolution failed for ${host}: ${err?.message || 'unknown error'}`);
  }

  if (!addresses || addresses.length === 0) {
    throw new SsrfGuardError(`DNS resolution returned no addresses for ${host}.`);
  }

  for (const addr of addresses) {
    const reason = getBlockedIpReason(addr.address);
    if (reason) {
      throw new SsrfGuardError(
        `Connection to ${host} blocked: resolved IP ${addr.address} is a ${reason}.`
      );
    }
  }

  return {
    host,
    port,
    resolvedAddresses: addresses,
  };
}

/**
 * Returns a Node net/tls custom lookup function pinned to the previously validated addresses
 * and re-checked on invocation to prevent DNS rebinding (TOCTOU) attacks.
 */
export function createPinnedSafeLookup(
  validatedTarget: ValidatedTarget,
  lookupFn: DnsLookupFn = defaultDnsLookup
): (
  hostname: string,
  options: dns.LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void
) => void {
  const expectedHost = validatedTarget.host.toLowerCase();

  return (hostname, options, callback) => {
    const cleanHostname = hostname.trim().replace(/^\[|\]$/g, '').toLowerCase();

    const respondWith = (addresses: LookupAddress[]) => {
      for (const addr of addresses) {
        const reason = getBlockedIpReason(addr.address);
        if (reason) {
          const err = new SsrfGuardError(
            `DNS rebinding blocked for ${hostname}: ${addr.address} is a ${reason}`
          ) as NodeJS.ErrnoException;
          err.code = 'ESSRFBLOCKED';
          callback(err, '');
          return;
        }
      }

      if (options && (options as LookupAllOptions).all) {
        callback(null, addresses);
      } else {
        const preferred =
          options?.family === 6
            ? addresses.find((a) => a.family === 6) || addresses[0]
            : options?.family === 4
            ? addresses.find((a) => a.family === 4) || addresses[0]
            : addresses[0];
        callback(null, preferred.address, preferred.family);
      }
    };

    if (cleanHostname === expectedHost && validatedTarget.resolvedAddresses.length > 0) {
      respondWith(validatedTarget.resolvedAddresses);
      return;
    }

    if (net.isIP(cleanHostname) !== 0) {
      respondWith([{ address: cleanHostname, family: net.isIP(cleanHostname) }]);
      return;
    }

    lookupFn(cleanHostname, { all: true, verbatim: true })
      .then(respondWith)
      .catch((err) => callback(err, ''));
  };
}
