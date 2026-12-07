import * as Network from 'expo-network';
import { create } from 'zustand';
import { jellyfin, JellyfinError, normalizeServerUrl, type JellyfinUser } from './jellyfin';
import { deleteKey, readKey, writeKey } from './keychain';
import { looksLocal, preferredReachable, type ServerAddress } from './servers';

const KEYS = {
  serverUrl: 'visalis_server_url',
  serverId: 'visalis_server_id',
  serverName: 'visalis_server_name',
  addresses: 'visalis_server_addresses',
  token: 'visalis_token',
  user: 'visalis_user',
  deviceId: 'visalis_device_id',
} as const;

export type AuthStatus = 'loading' | 'locked' | 'signedOut' | 'signedIn' | 'offline';

type AuthState = {
  status: AuthStatus;
  serverUrl: string | null;
  serverId: string | null;
  serverName: string | null;
  addresses: ServerAddress[];
  token: string | null;
  user: JellyfinUser | null;
  deviceId: string;
  unreachable: boolean;
  load: () => Promise<void>;
  signIn: (serverUrl: string, username: string, password: string) => Promise<void>;
  signInWithQuickConnect: (serverUrl: string, secret: string) => Promise<void>;
  enterOfflineMode: () => void;
  signOut: () => Promise<void>;
  verify: () => Promise<boolean>;
  pickServer: () => Promise<string | null>;
  addAddress: (rawUrl: string) => Promise<{ ok: boolean; error?: string }>;
  removeAddress: (url: string) => Promise<void>;
  toggleAddressLocal: (url: string) => Promise<void>;
};

function generateDeviceId(): string {
  const bytes = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0'));
  return `visalis-ios-${bytes.join('')}`;
}

let networkSub: ReturnType<typeof Network.addNetworkStateListener> | null = null;
let lastPickAt = 0;

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  serverUrl: null,
  serverId: null,
  serverName: null,
  addresses: [],
  token: null,
  user: null,
  deviceId: '',
  unreachable: false,

  load: async () => {
    try {
      let deviceId = await readKey(KEYS.deviceId);
      if (!deviceId) {
        deviceId = generateDeviceId();
        await writeKey(KEYS.deviceId, deviceId);
      }
      const [serverUrl, serverId, serverName, rawAddresses, token, rawUser] = await Promise.all([
        readKey(KEYS.serverUrl),
        readKey(KEYS.serverId),
        readKey(KEYS.serverName),
        readKey(KEYS.addresses),
        readKey(KEYS.token),
        readKey(KEYS.user),
      ]);

      if (!serverUrl || !token || !rawUser) {
        set({ status: 'signedOut', deviceId, serverUrl: null, token: null, user: null, addresses: [], unreachable: false });
        return;
      }

      const user = JSON.parse(rawUser) as JellyfinUser;
      let addresses: ServerAddress[] = [];
      if (rawAddresses) {
        try {
          addresses = JSON.parse(rawAddresses) as ServerAddress[];
        } catch {
          addresses = [];
        }
      }
      if (!addresses.length) {
        addresses = [{ url: serverUrl, local: looksLocal(serverUrl) }];
      }

      set({
        status: 'signedIn',
        deviceId,
        serverUrl,
        serverId,
        serverName,
        addresses,
        token,
        user,
        unreachable: false,
      });

      if (!networkSub) {
        networkSub = Network.addNetworkStateListener(() => {
          if (get().status === 'signedIn') {
            get().pickServer().catch(() => undefined);
          }
        });
      }

      // Verify & pick preferred address in background (offline-first).
      get().verify().catch(() => undefined);
    } catch (error) {
      // Keychain locked before first unlock: never wipe credentials.
      console.warn('[auth] keychain unavailable', error);
      set({ status: 'locked' });
    }
  },

  signIn: async (rawServer, username, password) => {
    const url = normalizeServerUrl(rawServer);
    if (!url) throw new Error('Invalid server URL');
    let deviceId = get().deviceId;
    if (!deviceId) {
      deviceId = generateDeviceId();
      await writeKey(KEYS.deviceId, deviceId);
    }
    const [info, auth] = await Promise.all([
      jellyfin.publicInfo(url, deviceId, 8000),
      jellyfin.authenticateByName(url, deviceId, username, password),
    ]);
    const addresses: ServerAddress[] = [{ url, local: looksLocal(url) }];
    await Promise.all([
      writeKey(KEYS.serverUrl, url),
      writeKey(KEYS.serverId, auth.ServerId || info.Id),
      writeKey(KEYS.serverName, info.ServerName || 'Jellyfin'),
      writeKey(KEYS.addresses, JSON.stringify(addresses)),
      writeKey(KEYS.token, auth.AccessToken),
      writeKey(KEYS.user, JSON.stringify(auth.User)),
    ]);
    set({
      status: 'signedIn',
      deviceId,
      serverUrl: url,
      serverId: auth.ServerId || info.Id,
      serverName: info.ServerName || 'Jellyfin',
      addresses,
      token: auth.AccessToken,
      user: auth.User,
      unreachable: false,
    });
  },

  signInWithQuickConnect: async (rawServer, secret) => {
    const url = normalizeServerUrl(rawServer);
    if (!url) throw new Error('Invalid server URL');
    let deviceId = get().deviceId;
    if (!deviceId) {
      deviceId = generateDeviceId();
      await writeKey(KEYS.deviceId, deviceId);
    }
    const [info, auth] = await Promise.all([
      jellyfin.publicInfo(url, deviceId, 8000),
      jellyfin.authenticateWithQuickConnect(url, deviceId, secret),
    ]);
    const addresses: ServerAddress[] = [{ url, local: looksLocal(url) }];
    await Promise.all([
      writeKey(KEYS.serverUrl, url),
      writeKey(KEYS.serverId, auth.ServerId || info.Id),
      writeKey(KEYS.serverName, info.ServerName || 'Jellyfin'),
      writeKey(KEYS.addresses, JSON.stringify(addresses)),
      writeKey(KEYS.token, auth.AccessToken),
      writeKey(KEYS.user, JSON.stringify(auth.User)),
    ]);
    set({
      status: 'signedIn',
      deviceId,
      serverUrl: url,
      serverId: auth.ServerId || info.Id,
      serverName: info.ServerName || 'Jellyfin',
      addresses,
      token: auth.AccessToken,
      user: auth.User,
      unreachable: false,
    });
  },

  enterOfflineMode: () => {
    set({ status: 'offline', unreachable: true });
  },

  signOut: async () => {
    await Promise.all([
      deleteKey(KEYS.serverUrl),
      deleteKey(KEYS.serverId),
      deleteKey(KEYS.serverName),
      deleteKey(KEYS.addresses),
      deleteKey(KEYS.token),
      deleteKey(KEYS.user),
    ]).catch(() => undefined);
    set({
      status: 'signedOut',
      serverUrl: null,
      serverId: null,
      serverName: null,
      addresses: [],
      token: null,
      user: null,
      unreachable: false,
    });
  },

  verify: async () => {
    const { serverUrl, token, deviceId } = get();
    if (!serverUrl || !token) return false;
    const best = await get().pickServer();
    if (best) {
      try {
        const user = await jellyfin.me(best, deviceId, token, 5000);
        await writeKey(KEYS.user, JSON.stringify(user)).catch(() => undefined);
        set({ user, unreachable: false });
        return true;
      } catch (error) {
        if (error instanceof JellyfinError && error.status === 401) {
          await get().signOut();
          return false;
        }
      }
    }
    set({ unreachable: true });
    return false;
  },

  pickServer: async () => {
    const now = Date.now();
    const { addresses, deviceId, token, serverId, serverUrl } = get();
    if (!token || !addresses.length) return null;
    if (now - lastPickAt < 2500 && !get().unreachable) return serverUrl;
    lastPickAt = now;
    const picked = await preferredReachable(addresses, deviceId, token, serverId, 3000);
    if (picked) {
      if (picked !== serverUrl) {
        await writeKey(KEYS.serverUrl, picked).catch(() => undefined);
      }
      set({ serverUrl: picked, unreachable: false });
      return picked;
    }
    set({ unreachable: true });
    return null;
  },

  addAddress: async (rawUrl) => {
    const url = normalizeServerUrl(rawUrl);
    if (!url) return { ok: false, error: 'Invalid URL' };
    const { addresses, deviceId, token, serverId } = get();
    if (addresses.some((a) => a.url === url)) return { ok: true };
    if (token) {
      try {
        const info = await jellyfin.publicInfo(url, deviceId, 5000);
        if (serverId && info.Id !== serverId) {
          return { ok: false, error: 'This address belongs to a different Jellyfin server.' };
        }
        await jellyfin.me(url, deviceId, token, 5000);
      } catch {
        // Still allow saving an unreachable address (e.g. adding LAN IP while away from home).
      }
    }
    const next = [...addresses, { url, local: looksLocal(url) }];
    await writeKey(KEYS.addresses, JSON.stringify(next));
    set({ addresses: next });
    return { ok: true };
  },

  removeAddress: async (url) => {
    const { addresses, serverUrl } = get();
    if (addresses.length <= 1) return;
    const next = addresses.filter((a) => a.url !== url);
    await writeKey(KEYS.addresses, JSON.stringify(next));
    const nextActive = serverUrl === url ? next[0].url : serverUrl;
    if (nextActive && nextActive !== serverUrl) {
      await writeKey(KEYS.serverUrl, nextActive);
    }
    set({ addresses: next, serverUrl: nextActive });
  },

  toggleAddressLocal: async (url) => {
    const next = get().addresses.map((a) => (a.url === url ? { ...a, local: !a.local } : a));
    await writeKey(KEYS.addresses, JSON.stringify(next));
    set({ addresses: next });
  },
}));
