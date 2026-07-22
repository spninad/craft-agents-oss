import { describe, it, expect } from 'bun:test';
import {
  getAcpConfigFromConnection,
  validateAcpConfig,
  getAcpDisplayLabel,
  ACP_PROVIDER_TYPE,
} from '../acp/config.ts';
import type { AcpAgentConfig } from '../acp/types.ts';
import type { LlmConnection } from '../../config/llm-connections.ts';

function makeConnection(overrides: Partial<LlmConnection>): LlmConnection {
  return {
    slug: 'test',
    name: 'Test',
    providerType: 'acp',
    authType: 'none',
    isDefault: false,
    ...overrides,
  } as LlmConnection;
}

describe('ACP config helpers', () => {
  describe('getAcpConfigFromConnection', () => {
    it('returns null for non-acp providerType', () => {
      const conn = makeConnection({ providerType: 'pi' });
      expect(getAcpConfigFromConnection(conn)).toBeNull();
    });

    it('returns null when acpConfig is missing', () => {
      const conn = makeConnection({});
      expect(getAcpConfigFromConnection(conn)).toBeNull();
    });

    it('returns the stored acpConfig for acp provider', () => {
      const cfg: AcpAgentConfig = { command: 'npx', args: ['@my-agent/cli'] };
      const conn = makeConnection({ acpConfig: cfg } as Partial<LlmConnection>);
      expect(getAcpConfigFromConnection(conn)).toEqual(cfg);
    });
  });

  describe('validateAcpConfig', () => {
    it('returns error when command is empty', () => {
      expect(validateAcpConfig({ command: '' })).toBe('ACP agent command is required.');
    });

    it('returns error when command is whitespace', () => {
      expect(validateAcpConfig({ command: '   ' })).toBe('ACP agent command is required.');
    });

    it('returns null when command is present', () => {
      expect(validateAcpConfig({ command: 'npx' })).toBeNull();
    });

    it('returns null for a fully-populated config', () => {
      expect(validateAcpConfig({
        command: 'python',
        args: ['-m', 'my_agent'],
        env: { API_KEY: 'x' },
        cwd: '/tmp',
      })).toBeNull();
    });
  });

  describe('getAcpDisplayLabel', () => {
    it('uses the name when set', () => {
      expect(getAcpDisplayLabel({ command: 'npx', name: 'My Agent' })).toBe('My Agent');
    });

    it('falls back to command when name is empty', () => {
      expect(getAcpDisplayLabel({ command: 'npx', name: '' })).toBe('npx');
    });

    it('falls back to command when name is whitespace', () => {
      expect(getAcpDisplayLabel({ command: 'npx', name: '  ' })).toBe('npx');
    });

    it('falls back to command when name is undefined', () => {
      expect(getAcpDisplayLabel({ command: 'python' })).toBe('python');
    });
  });

  describe('ACP_PROVIDER_TYPE', () => {
    it('is the string "acp"', () => {
      expect(ACP_PROVIDER_TYPE).toBe('acp');
    });
  });
});
