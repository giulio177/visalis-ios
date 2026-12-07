import { jellyfin, normalizeServerUrl } from './jellyfin';

/** One address of the same Jellyfin server; `local` addresses (home LAN) are preferred when reachable. */
export type ServerAddress = { url: string; local: boolean };

/**
 * Guesses whether an address is on the home LAN (private IPv4 / localhost / `.local`).
 * Tailscale CGNAT (100.64.0.0/10) and public domains default to remote/VPN.
 */
export function looksLocal(raw: string): boolean {
  const url = normalizeServerUrl(raw);
  const host = /^https?:\/\/(\[[^\]]+\]|[^/:]+)/i.exec(url)?.[1]?.toLowerCase() ?? '';
  if (host === 'localhost' || host.endsWith('.local')) return true;
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!ip) return false;
  const a = Number(ip[1]);
  const b = Number(ip[2]);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Home LAN addresses first, then remote/VPN addresses, each group in user order. */
export function byPreference(addresses: ServerAddress[]): ServerAddress[] {
  return [...addresses.filter((a) => a.local), ...addresses.filter((a) => !a.local)];
}

/**
 * Probes every configured server address concurrently and returns the most preferred
 * address that confirms our Jellyfin token, or null if none is reachable.
 */
export async function preferredReachable(
  addresses: ServerAddress[],
  deviceId: string,
  token: string,
  expectedServerId?: string | null,
  timeoutMs = 3000,
): Promise<string | null> {
  const ordered = byPreference(addresses);
  const checks = ordered.map(async (entry) => {
    try {
      const [info] = await Promise.all([
        jellyfin.publicInfo(entry.url, deviceId, timeoutMs),
        jellyfin.me(entry.url, deviceId, token, timeoutMs),
      ]);
      if (expectedServerId && info.Id !== expectedServerId) return false;
      return true;
    } catch {
      return false;
    }
  });
  for (let i = 0; i < ordered.length; i++) {
    if (await checks[i]) return ordered[i].url;
  }
  return null;
}
