import * as SecureStore from 'expo-secure-store';

/**
 * Keychain access for Visalis. AFTER_FIRST_UNLOCK keeps credentials readable even when
 * background URLSession wakes the app while the iPhone is locked.
 */
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

export const readKey = (key: string) => SecureStore.getItemAsync(key, OPTIONS);

export const writeKey = (key: string, value: string) => SecureStore.setItemAsync(key, value, OPTIONS);

export const deleteKey = (key: string) => SecureStore.deleteItemAsync(key, OPTIONS);
