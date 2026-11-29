import { isIP } from "node:net";

export function isPublicIpv4(address) {
  if (typeof address !== "string" || isIP(address) !== 4) return false;
  const [a, b, c] = address.split(".").map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || a === 169 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}

export function validateAcquisitionUrl(value) {
  if (typeof value !== "string" || value.length > 2048) throw new Error("invalid acquisition URL");
  const target = new URL(value);
  const host = target.hostname.toLowerCase();
  const hostIsV4 = isPublicIpv4(host);
  const publicName = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$/.test(host) &&
    !/\.(internal|local|localhost|test|invalid|onion|home|lan)$/.test(host);
  if (!["http:", "https:"].includes(target.protocol) || target.port ||
      target.username || target.password || target.hash || (!hostIsV4 && !publicName)) {
    throw new Error("invalid acquisition destination");
  }
  return target;
}
