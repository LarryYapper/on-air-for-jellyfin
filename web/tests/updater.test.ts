import { describe, expect, it } from 'vitest';
import {
  needsServerPluginUpdate,
  parseMinServerPluginVersion,
} from '../src/standalone/updater';

describe('server plugin update gating', () => {
  it('parses hidden HTML comment marker from release notes', () => {
    const notes = `## What's Changed\n- UI polish\n<!-- onair:min-server-plugin=2.8.0 -->`;
    expect(parseMinServerPluginVersion(notes)).toBe('2.8.0');
  });

  it('parses plain text Min-Server-Plugin line from release notes', () => {
    const notes = `Release notes\nMin-Server-Plugin: v2.9.0`;
    expect(parseMinServerPluginVersion(notes)).toBe('2.9.0');
  });

  it('returns null when release notes do not declare a server plugin requirement', () => {
    expect(parseMinServerPluginVersion('Client-only UI tweaks and fixes.')).toBeNull();
    expect(parseMinServerPluginVersion('')).toBeNull();
  });

  it('only flags server plugin update when installed server is strictly older than required minimum', () => {
    // Client 2.8.1 requires server 2.8.0 -> server 2.8.0 does NOT need update
    expect(needsServerPluginUpdate('2.8.0', '2.8.0')).toBe(false);
    expect(needsServerPluginUpdate('2.8.0', '2.8.1')).toBe(false);
    expect(needsServerPluginUpdate('2.8.0', '2.9.0')).toBe(false);

    // Server 2.7.3 is strictly older than required 2.8.0 -> DOES need update
    expect(needsServerPluginUpdate('2.8.0', '2.7.3')).toBe(true);
    expect(needsServerPluginUpdate('2.9.0', '2.8.0')).toBe(true);

    // Missing/null requirement or unknown server version -> never false-alarm
    expect(needsServerPluginUpdate(null, '2.7.3')).toBe(false);
    expect(needsServerPluginUpdate('2.8.0', null)).toBe(false);
  });
});
