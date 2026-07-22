/**
 * ACP (Agent Client Protocol) Types
 *
 * Type definitions for integrating external ACP-compatible agents as a
 * backend provider. ACP standardizes communication between code editors
 * (clients) and AI coding agents over JSON-RPC 2.0.
 *
 * In Craft Agents, ACP agents are spawned as subprocesses and communicated
 * with over stdio. The AcpAgent backend bridges ACP session/update
 * notifications into the existing AgentBackend event stream.
 *
 * @see https://agentclientprotocol.com
 */

/**
 * Configuration for an ACP agent connection.
 * Stored as part of an LlmConnection when providerType is 'acp'.
 */
export interface AcpAgentConfig {
  /** Command to spawn the ACP agent (e.g. 'npx', 'python', './agent'). */
  command: string;
  /** Arguments to pass to the command. */
  args?: string[];
  /** Environment variables for the subprocess. */
  env?: Record<string, string>;
  /** Working directory for the subprocess. */
  cwd?: string;
  /** Optional agent name override (defaults to the command). */
  name?: string;
  /** Optional model hint passed to the agent via session config. */
  model?: string;
}

/**
 * Capabilities advertised by the ACP agent during initialization.
 * Mirrors the relevant subset of the ACP InitializeResult schema.
 */
export interface AcpAgentCapabilities {
  /** Agent supports loading existing sessions. */
  loadSession?: boolean;
  /** Agent supports session/prompt cancellation. */
  promptCancellation?: boolean;
  /** Agent supports session/set_mode. */
  sessionModes?: boolean;
  /** Agent supports terminal operations. */
  terminal?: boolean;
  /** Agent supports filesystem read. */
  fsReadTextFile?: boolean;
  /** Agent supports filesystem write. */
  fsWriteTextFile?: boolean;
  /** Agent requires authentication. */
  authentication?: boolean;
}

/**
 * ACP content block kinds (subset relevant to Craft Agents).
 */
export type AcpContentBlockKind =
  | 'text'
  | 'resource'
  | 'resource_link'
  | 'image'
  | 'tool_call'
  | 'tool_call_update'
  | 'thought';

/**
 * ACP session update event kinds.
 */
export type AcpSessionUpdateKind =
  | 'message'
  | 'tool_call'
  | 'tool_call_update'
  | 'plan'
  | 'available_commands_update'
  | 'mode_change'
  | 'session_info_update'
  | 'usage';

/**
 * Stop reason for a completed prompt turn.
 */
export type AcpStopReason =
  | 'stop'
  | 'cancelled'
  | 'usage_limit'
  | 'error';

/**
 * Bridge event emitted by the AcpAgent backend.
 * Maps ACP session/update notifications to the existing AgentBackend event stream.
 */
export type AcpBridgeEvent =
  | { kind: 'text'; text: string }
  | { kind: 'thought'; text: string }
  | { kind: 'tool_call'; toolCallId: string; toolName: string; rawInput: string }
  | { kind: 'tool_call_update'; toolCallId: string; status: 'in_progress' | 'completed' | 'failed'; output?: string }
  | { kind: 'plan'; plan: unknown }
  | { kind: 'usage'; inputTokens: number; outputTokens: number }
  | { kind: 'error'; message: string }
  | { kind: 'done'; stopReason: AcpStopReason };
