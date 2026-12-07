// Prints the AltStore / SideStore source for the release being built.
// Usage: node scripts/altstore-source.mjs Visalis.ipa > altstore-source.json
// Reads APP_VERSION, APP_BUILD, GITHUB_REPOSITORY, and GITHUB_REF_NAME from the environment.
import { statSync } from 'node:fs';
import { basename } from 'node:path';

const ipa = process.argv[2];
const repo = process.env.GITHUB_REPOSITORY ?? 'giulio177/visalis-ios';
const tag = process.env.GITHUB_REF_NAME ?? `v${process.env.APP_VERSION}`;
const version = process.env.APP_VERSION;
const base = `https://github.com/${repo}`;

const source = {
  name: 'Visalis',
  identifier: 'io.github.giulio177.visalis.source',
  subtitle: 'iOS client for Jellyfin movies and TV shows',
  sourceURL: `${base}/releases/latest/download/altstore-source.json`,
  iconURL: `https://raw.githubusercontent.com/${repo}/main/assets/icon.png`,
  tintColor: '#3b82f6',
  apps: [
    {
      name: 'Visalis',
      bundleIdentifier: 'io.github.giulio177.visalis',
      developerName: 'giulio177',
      subtitle: 'Your Jellyfin video library, online and offline',
      localizedDescription:
        'Connect directly to your Jellyfin server with full Custom CSS skin support online and offline, reliable background downloads, and a hardware-accelerated Apple-style video player.',
      iconURL: `https://raw.githubusercontent.com/${repo}/main/assets/icon.png`,
      tintColor: '#3b82f6',
      category: 'entertainment',
      screenshots: [],
      versions: [
        {
          version,
          buildVersion: process.env.APP_BUILD ?? '1',
          date: new Date().toISOString(),
          localizedDescription: `See ${base}/releases/tag/${tag}`,
          downloadURL: `${base}/releases/download/${tag}/${basename(ipa)}`,
          size: statSync(ipa).size,
          minOSVersion: '16.4',
        },
      ],
      appPermissions: {
        entitlements: [],
        privacy: {
          NSLocalNetworkUsageDescription: 'Visalis connects directly to your Jellyfin server on your home network.',
        },
      },
    },
  ],
  news: [],
};

process.stdout.write(JSON.stringify(source, null, 2) + '\n');
