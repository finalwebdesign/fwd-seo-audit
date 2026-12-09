// Guards against using the crawler to reach internal networks (SSRF).
import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from './config.js';

const blockedV4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

const v4ToInt = (ip) => ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const n = v4ToInt(ip);
    return blockedV4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (v4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l === '::' || l === '::1') return true;
    const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(l);
  }
  return true;
}

/** Normalises user input like "example.com" into a URL object, or throws. */
export function normaliseSiteUrl(input) {
  let raw = String(input || '').trim();
  if (!raw) throw new UserError('Enter a website address.');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !/^https?:\/\//i.test(raw)) {
    throw new UserError('Only http and https sites can be audited.');
  }
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new UserError('That does not look like a website address.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new UserError('Only http and https sites can be audited.');
  if (url.username || url.password) throw new UserError('Remove the username and password from the address.');
  if (!config.allowPrivateHosts && (!url.hostname.includes('.') || net.isIP(url.hostname))) {
    throw new UserError('Enter a public domain name, such as example.com.');
  }
  url.hash = '';
  return url;
}

/** Throws if the host resolves to a private or reserved address. */
export async function assertPublicHost(hostname) {
  if (config.allowPrivateHosts) return;
  let addrs;
  try {
    addrs = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new UserError(`We could not find ${hostname}. Check the spelling.`);
  }
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
    throw new UserError(`${hostname} is not a public website.`);
  }
}

export class UserError extends Error {
  constructor(message) {
    super(message);
    this.userFacing = true;
  }
}

/**
 * DNS lookup used by the crawler's HTTP agent. It re-checks every connection, so a
 * hostname cannot pass the first check and then resolve to a private address (DNS rebinding).
 */
export function safeLookup(hostname, options, callback) {
  dns
    .lookup(hostname, { all: true, verbatim: true })
    .then((addrs) => {
      const bad = !config.allowPrivateHosts && (!addrs.length || addrs.some((a) => isPrivateIp(a.address)));
      if (bad) return callback(new UserError(`${hostname} is not a public website.`));
      if (options?.all) return callback(null, addrs);
      callback(null, addrs[0].address, addrs[0].family);
    })
    .catch((err) => callback(err));
}
