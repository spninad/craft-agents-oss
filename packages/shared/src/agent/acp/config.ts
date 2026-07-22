/**
 * ACP Agent Configuration
 *
 * Helpers for resolving ACP agent configs from LLM connections and
 * validating setup payloads.
 */

import type { LlmConnection } from '../../config/llm-connections.ts';
import type { AcpAgentConfig } from './types.ts';

/**
 * LLM connection provider type for ACP agents.
 * Added to the LlmProviderType union via module augmentation in the config layer.
 */
export const ACP_PROVIDER_TYPE = 'acp' as const;

/**
 * Extract ACP agent config from an LLM connection.
 * Returns null if the connection is not an ACP provider.
 */
export function getAcpConfigFromConnection(connection: LlmConnection): AcpAgentConfig | null {
  if (connection.providerType !== ACP_PROVIDER_TYPE) return null;
  const stored = (connection as LlmConnection & { acpConfig?: AcpAgentConfig }).acpConfig;
  if (!stored) return null;
  return stored;
}

/**
 * Validate an ACP agent config. Returns an error message string if invalid.
 */
export function validateAcpConfig(config: AcpAgentConfig): string | null {
  if (!config.command?.trim()) {
    return 'ACP agent command is required.';
  }
  return null;
}

/**
 * Build a display label for an ACP agent config.
 */
export function getAcpDisplayLabel(config: AcpAgentConfig): string {
  return config.name?.trim() || config.command;
}
