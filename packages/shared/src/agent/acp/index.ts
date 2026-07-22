/**
 * ACP (Agent Client Protocol) integration
 *
 * Public exports for the ACP backend provider.
 */

export type {
  AcpAgentConfig,
  AcpAgentCapabilities,
  AcpContentBlockKind,
  AcpSessionUpdateKind,
  AcpStopReason,
  AcpBridgeEvent,
} from './types.ts';

export {
  ACP_PROVIDER_TYPE,
  getAcpConfigFromConnection,
  validateAcpConfig,
  getAcpDisplayLabel,
} from './config.ts';
