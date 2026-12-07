import { File, Paths } from 'expo-file-system';

/**
 * Reads ExpirationDate from embedded.mobileprovision (SideStore/AltStore 7-day free Apple ID signature).
 * Returns null in unsigned or simulator builds.
 */
export function signatureExpiry(): Date | null {
  try {
    const file = new File(Paths.bundle, 'embedded.mobileprovision');
    if (!file.exists) return null;
    const bytes = file.bytesSync();
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    const match = /<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/.exec(text);
    const date = match ? new Date(match[1]) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
  } catch {
    return null;
  }
}

export function daysLeft(expiry: Date, now = new Date()): number {
  return Math.floor((expiry.getTime() - now.getTime()) / 86400000);
}
