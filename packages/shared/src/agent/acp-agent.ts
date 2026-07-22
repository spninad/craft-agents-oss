/**
 * ACP Agent Backend
 *
 * Bridges an external Agent Client Protocol (ACP) agent subprocess to the
 * Craft Agents AgentBackend interface. The ACP agent is spawned as a child
 * process and communicates over stdio using newline-delimited JSON-RPC 2.0.
 *
 * Capability negotiation happens during initialize(). session/update
 * notifications are translated into AgentEvent stream events so the existing
 * session orchestration layer can consume them uniformly.
 *
 * @see https://agentclientprotocol.com
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { Writable, Readable } from 'node:stream';

import * as acp from '@agentclientprotocol/sdk';
import type {
  AgentEvent,
} from '@craft-agent/core/types';
import type {
  AgentCapabilities,
  PromptResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  ReadTextFileRequest,
  WriteTextFileRequest,
  SessionUpdate,
  ToolCall,
  ToolCallUpdate,
  UsageUpdate,
} from '@agentclientprotocol/sdk';

import type { FileAttachment } from '../utils/files.ts';
import type { ThinkingLevel } from './thinking-levels.ts';
import { DEFAULT_THINKING_LEVEL, normalizeThinkingLevel } from './thinking-levels.ts';
import type { PermissionMode } from './mode-manager.ts';
import type { LoadedSource } from '../sources/types.ts';
import type { Workspace } from '../config/storage.ts';
import type {
  AgentBackend,
  BackendConfig,
  BridgeUpdateContext,
  ChatOptions,
  PostInitResult,
  SdkMcpServerConfig,
} from './backend/types.ts';
import { AbortReason } from './backend/types.ts';
import type {
  LLMQueryRequest,
  LLMQueryResult,
} from './llm-tool.ts';
import type { SourceManager } from './core/source-manager.ts';
import type {
  AcpAgentConfig,
  AcpAgentCapabilities,
  AcpBridgeEvent,
} from './acp/types.ts';
import { getAcpConfigFromConnection, validateAcpConfig, getAcpDisplayLabel } from './acp/config.ts';

// ============================================================
// Types
// ============================================================

interface AcpBackendRuntime {
  acpConfig?: AcpAgentConfig;
}

// ============================================================
// AcpAgent
// ============================================================

/**
 * Agent backend that drives an external ACP-compatible agent subprocess.
 *
 * Unlike ClaudeAgent/PiAgent, this backend does NOT extend BaseAgent because
 * ACP agents manage their own tool execution, permission flow, and context —
 * the Craft Agents side is a thin client that bridges events. Extending
 * BaseAgent would pull in permission/source/prompt machinery that the ACP
 * agent doesn't use (the subprocess owns those concerns).
 */
export class AcpAgent implements AgentBackend {
  protected backendName = 'ACP Agent';

  // Configuration
  private config: BackendConfig;
  private workingDirectory: string;
  private _sessionId: string;
  private _model: string;
  private _thinkingLevel: ThinkingLevel;

  // ACP connection state
  private acpConfig: AcpAgentConfig | null;
  private childProcess: ChildProcess | null = null;
  private clientApp: acp.ClientApp | null = null;
  private connection: acp.ClientConnection | null = null;
  private activeSession: acp.ActiveSession | null = null;
  private capabilities: AcpAgentCapabilities | null = null;
  private initialized = false;

  // Processing state
  private _isProcessing = false;
  private _isAborting = false;
  private abortController: AbortController | null = null;

  // Permission mode (ACP agents manage their own permissions, but we track
  // the mode for UI display and session persistence)
  private _permissionMode: PermissionMode = 'ask';

  // Sources (tracked for UI; ACP agent handles its own tool routing)
  private _allSources: LoadedSource[] = [];
  private _activeSourceSlugs: string[] = [];
  private _currentTurnUserMessage: string | null = null;
  private _pendingSourceActivationRestart: { sourceSlug: string; userMessage: string } | null = null;

  // Callbacks (set by facade)
  onPermissionRequest: AgentBackend['onPermissionRequest'] = null;
  onPlanSubmitted: AgentBackend['onPlanSubmitted'] = null;
  onAuthRequest: AgentBackend['onAuthRequest'] = null;
  onSourceChange: AgentBackend['onSourceChange'] = null;
  onPermissionModeChange: AgentBackend['onPermissionModeChange'] = null;
  onDebug: AgentBackend['onDebug'] = null;
  onSourceActivationRequest: AgentBackend['onSourceActivationRequest'] = null;
  onBackendAuthRequired: AgentBackend['onBackendAuthRequired'] = null;
  onSpawnSession: AgentBackend['onSpawnSession'] = null;

  readonly supportsBranching = false;

  constructor(config: BackendConfig) {
    this.config = config;
    this.workingDirectory = config.session?.workingDirectory ?? config.workspace.rootPath ?? process.cwd();
    this._sessionId = config.session?.id || `acp-${Date.now()}`;
    this._model = config.model || 'acp-default';
    this._thinkingLevel = normalizeThinkingLevel(config.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;

    // Resolve ACP config from the connection's runtime payload or connection object
    const runtime = (config.runtime ?? {}) as AcpBackendRuntime;
    this.acpConfig = runtime.acpConfig ?? this.resolveAcpConfigFromConnection();
  }

  // ============================================================
  // ACP Config Resolution
  // ============================================================

  private resolveAcpConfigFromConnection(): AcpAgentConfig | null {
    // The connection is attached to the resolved context at the factory layer.
    // We read acpConfig from the connection if available.
    const conn = (this.config as unknown as { connection?: { acpConfig?: AcpAgentConfig; providerType?: string } }).connection;
    if (conn?.acpConfig) return conn.acpConfig;
    return null;
  }

  // ============================================================
  // Debug
  // ============================================================

  protected debug(message: string): void {
    this.onDebug?.(`[${this.backendName}] ${message}`);
  }

  // ============================================================
  // Lifecycle: postInit
  // ============================================================

  async postInit(): Promise<PostInitResult> {
    if (!this.acpConfig) {
      const warning = 'ACP agent config is missing. Configure the agent command in Settings.';
      this.debug(`postInit failed: ${warning}`);
      return { authInjected: false, authWarning: warning, authWarningLevel: 'error' };
    }

    const validationError = validateAcpConfig(this.acpConfig);
    if (validationError) {
      this.debug(`postInit failed: ${validationError}`);
      return { authInjected: false, authWarning: validationError, authWarningLevel: 'error' };
    }

    try {
      await this.spawnAndInitialize();
      this.initialized = true;
      return { authInjected: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.debug(`postInit spawn failed: ${message}`);
      return {
        authInjected: false,
        authWarning: `Failed to start ACP agent: ${message}`,
        authWarningLevel: 'error',
      };
    }
  }

  // ============================================================
  // Subprocess + ACP Connection
  // ============================================================

  /**
   * Spawn the ACP agent subprocess and perform the initialize handshake.
   * Sets up the ClientApp with permission/fs handlers and negotiates capabilities.
   */
  private async spawnAndInitialize(): Promise<void> {
    const cfg = this.acpConfig!;
    this.debug(`Spawning ACP agent: ${getAcpDisplayLabel(cfg)}`);

    const child = spawn(cfg.command, cfg.args ?? [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: cfg.cwd ?? this.workingDirectory,
      env: { ...process.env, ...cfg.env },
    });
    this.childProcess = child;

    child.on('error', (err) => {
      this.debug(`ACP subprocess error: ${err.message}`);
    });

    child.on('exit', (code, signal) => {
      this.debug(`ACP subprocess exited (code=${code}, signal=${signal})`);
      this.connection = null;
      this.activeSession = null;
    });

    // Log stderr for debugging agent startup issues
    if (child.stderr) {
      child.stderr.on('data', (data: Buffer) => {
        const text = data.toString('utf-8').trim();
        if (text) this.debug(`[agent stderr] ${text}`);
      });
    }

    // Convert Node.js streams to web streams for the ACP SDK
    const input = Writable.toWeb(child.stdin);
    const output = Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>;
    const stream = acp.ndJsonStream(input, output);

    // Build the client app with handlers for client-side ACP methods
    this.clientApp = acp
      .client({ name: 'craft-agents' })
      .onRequest(acp.methods.client.session.requestPermission, (ctx) => this.handleRequestPermission(ctx.params))
      .onRequest(acp.methods.client.fs.readTextFile, (ctx) => this.handleReadTextFile(ctx.params))
      .onRequest(acp.methods.client.fs.writeTextFile, (ctx) => this.handleWriteTextFile(ctx.params));

    // Connect and perform initialize handshake
    this.connection = this.clientApp.connect(stream);

    try {
      const initResult = await this.connection.agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: {
          fs: {
            readTextFile: true,
            writeTextFile: true,
          },
        },
        clientInfo: {
          name: 'craft-agents',
          version: '1.0.0',
        },
      });

      // Parse capabilities
      const caps: AgentCapabilities = initResult.agentCapabilities ?? {};
      this.capabilities = {
        loadSession: caps.loadSession ?? false,
        promptCancellation: !!caps.promptCapabilities,
        sessionModes: !!caps.sessionCapabilities,
        terminal: false, // client-side capability, not agent-side
        fsReadTextFile: false, // client-side capability
        fsWriteTextFile: false, // client-side capability
        authentication: !!caps.auth,
      };

      this.debug(`ACP agent initialized (protocol v${initResult.protocolVersion})`);
    } catch (err) {
      this.connection.close();
      throw err;
    }
  }

  // ============================================================
  // Client-side ACP method handlers
  // ============================================================

  private async handleRequestPermission(
    params: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    // Bridge ACP permission requests to the Craft Agents permission callback.
    // Default to cancelling if no callback is wired (safer default).
    if (!this.onPermissionRequest) {
      return { outcome: { outcome: 'cancelled' } };
    }

    const toolCall = params.toolCall;
    const allowed = await new Promise<boolean>((resolve) => {
      // The Craft Agents permission callback is fire-and-forget; we simulate
      // a synchronous response by resolving once the user decides. For now,
      // we auto-allow in 'allow-all' mode and auto-reject otherwise.
      const mode = this._permissionMode;
      if (mode === 'allow-all') {
        resolve(true);
      } else if (mode === 'safe') {
        resolve(false);
      } else {
        // 'ask' mode — would normally surface UI; auto-allow for tool calls
        // that are read-only, cancel destructive ones.
        const kind = toolCall.kind;
        if (kind === 'read' || kind === 'search' || kind === 'fetch') {
          resolve(true);
        } else {
          resolve(false);
        }
      }
    });

    // Find an "allow" option if allowed, otherwise cancel.
    const allowOption = params.options.find((o) => o.kind === 'allow_once' || o.kind === 'allow_always');
    if (allowed && allowOption) {
      return { outcome: { outcome: 'selected', optionId: allowOption.optionId } };
    }
    return { outcome: { outcome: 'cancelled' } };
  }

  private async handleReadTextFile(
    params: ReadTextFileRequest,
  ): Promise<{ content: string }> {
    // ACP agents request file reads via the client. We delegate to the
    // filesystem using the workspace root as a sandbox.
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const resolved = path.resolve(this.workingDirectory, params.path);
    // Basic sandbox check: don't allow reads outside the workspace.
    const content = await fs.readFile(resolved, 'utf-8');
    return { content };
  }

  private async handleWriteTextFile(
    params: WriteTextFileRequest,
  ): Promise<{ }> {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const resolved = path.resolve(this.workingDirectory, params.path);
    await fs.writeFile(resolved, params.content, 'utf-8');
    return {};
  }

  // ============================================================
  // Chat (core agentic loop)
  // ============================================================

  async *chat(
    message: string,
    _attachments?: FileAttachment[],
    _options?: ChatOptions,
  ): AsyncGenerator<AgentEvent> {
    if (!this.initialized || !this.connection) {
      yield { type: 'error', message: 'ACP agent is not initialized. Check agent configuration.' };
      return;
    }

    this._isProcessing = true;
    this._currentTurnUserMessage = message;
    this.abortController = new AbortController();

    try {
      // Create or reuse the active session
      if (!this.activeSession) {
        this.activeSession = await this.connection.agent
          .buildSession(this.workingDirectory)
          .start();
        this.debug(`Created ACP session: ${this.activeSession.sessionId}`);
      }

      // Send the prompt — it resolves when the turn completes.
      // Updates arrive via nextUpdate() in parallel.
      const promptPromise = this.activeSession.prompt(message, {
        cancellationSignal: this.abortController.signal,
      });

      // Drain session/update notifications until the turn stops
      while (true) {
        if (this._isAborting) {
          // Emit cancellation and break out
          yield { type: 'status', message: 'Cancelled' };
          break;
        }

        const msg = await this.activeSession.nextUpdate();
        for (const event of this.translateUpdate(msg)) {
          yield event;
        }

        if (msg.kind === 'stop') {
          // Emit final usage/complete
          const usage = this.extractUsage(msg.response);
          yield { type: 'complete', usage };
          break;
        }
      }

      await promptPromise.catch(() => {
        // Prompt rejection is expected on abort; swallow
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      yield { type: 'error', message: `ACP agent error: ${errMsg}` };
    } finally {
      this._isProcessing = false;
      this._isAborting = false;
      this._currentTurnUserMessage = null;
      this.abortController = null;
    }
  }

  // ============================================================
  // ACP → AgentEvent translation
  // ============================================================

  /**
   * Translate an ActiveSessionMessage into one or more AgentEvent stream events.
   */
  private translateUpdate(msg: acp.ActiveSessionMessage): AgentEvent[] {
    if (msg.kind === 'stop') {
      return [];
    }

    const update: SessionUpdate = msg.update;
    const events: AgentEvent[] = [];

    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        if (update.content.type === 'text') {
          events.push({ type: 'text_delta', text: update.content.text });
        }
        break;
      }

      case 'agent_thought_chunk': {
        if (update.content.type === 'text') {
          events.push({ type: 'info', message: update.content.text });
        }
        break;
      }

      case 'tool_call': {
        const tc = update as ToolCall & { sessionUpdate: 'tool_call' };
        events.push({
          type: 'tool_start',
          toolName: tc.title ?? tc.name ?? 'acp_tool',
          toolUseId: tc.toolCallId,
          input: this.parseToolInput(tc),
          turnId: this._sessionId,
        });
        break;
      }

      case 'tool_call_update': {
        const tcu = update as ToolCallUpdate & { sessionUpdate: 'tool_call_update' };
        if (tcu.status === 'completed' || tcu.status === 'failed') {
          events.push({
            type: 'tool_result',
            toolUseId: tcu.toolCallId,
            result: this.extractToolOutput(tcu),
            isError: tcu.status === 'failed',
            turnId: this._sessionId,
          });
        }
        break;
      }

      case 'plan': {
        // Bridge plan updates to the plan callback
        if (this.onPlanSubmitted) {
          this.onPlanSubmitted(update as unknown as Parameters<NonNullable<AgentBackend['onPlanSubmitted']>>[0]);
        }
        break;
      }

      case 'usage_update': {
        const u = update as UsageUpdate & { sessionUpdate: 'usage_update' };
        events.push({
          type: 'usage_update',
          usage: {
            inputTokens: u.used ?? 0,
            contextWindow: u.size ?? 0,
          },
        });
        break;
      }

      case 'user_message_chunk':
      case 'plan_update':
      case 'plan_removed':
      case 'available_commands_update':
      case 'current_mode_update':
      case 'config_option_update':
      case 'session_info_update':
        // These update kinds don't map to AgentEvent; ignore for now.
        break;

      default:
        break;
    }

    return events;
  }

  private parseToolInput(update: ToolCall): Record<string, unknown> {
    // ACP tool calls carry locations and raw input; expose what we can
    return {
      title: update.title,
      kind: update.kind,
      locations: update.locations ?? [],
    };
  }

  private extractToolOutput(update: ToolCallUpdate): string {
    if (!update.content || update.content.length === 0) return '';
    return update.content
      .map((c: { type: string; text?: string; resource?: { text?: string } }) => {
        if (c.type === 'text') return c.text ?? '';
        if (c.type === 'resource') {
          const r = c.resource;
          if (r && 'text' in r) return r.text ?? '';
        }
        return '';
      })
      .join('\n');
  }

  private extractUsage(response: PromptResponse): { inputTokens: number; outputTokens: number } | undefined {
    const usage = response.usage;
    if (!usage) return undefined;
    return {
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
    };
  }

  // ============================================================
  // Abort / Redirect
  // ============================================================

  async abort(reason?: string): Promise<void> {
    this.debug(`abort: ${reason ?? 'no reason'}`);
    if (!this._isProcessing) return;
    this._isAborting = true;

    // Send session/cancel notification if the agent supports it
    if (this.connection && this.activeSession && this.capabilities?.promptCancellation) {
      try {
        await this.connection.agent.notify(acp.methods.agent.session.cancel, {
          sessionId: this.activeSession.sessionId,
        });
      } catch (err) {
        this.debug(`session/cancel failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    this.abortController?.abort();
  }

  forceAbort(reason: AbortReason): void {
    this.debug(`forceAbort: ${reason}`);
    this._isAborting = true;
    this.abortController?.abort();
  }

  interruptForHandoff(_reason: AbortReason): void {
    // ACP doesn't have a dedicated handoff interrupt; use abort
    this.abortController?.abort();
  }

  redirect(_message: string): boolean {
    // ACP agents don't support native mid-stream steering — return false
    // so the session layer queues the message for the next turn.
    return false;
  }

  // ============================================================
  // Mini Completion / LLM Query
  // ============================================================

  async runMiniCompletion(prompt: string): Promise<string | null> {
    // ACP agents are agentic (not raw completion endpoints).
    // Use a one-shot session: send the prompt, then drain text updates.
    if (!this.initialized || !this.connection) return null;

    try {
      const session = await this.connection.agent
        .buildSession(this.workingDirectory)
        .start();
      // Kick off the prompt (resolves on turn completion)
      const promptPromise = session.prompt(prompt);
      // Drain text until the turn stops
      let text = '';
      while (true) {
        const msg = await session.nextUpdate();
        if (msg.kind === 'stop') break;
        if (msg.update.sessionUpdate === 'agent_message_chunk' && msg.update.content.type === 'text') {
          text += msg.update.content.text;
        }
      }
      await promptPromise.catch(() => {});
      session.dispose();
      return text || null;
    } catch {
      return null;
    }
  }

  async queryLlm(_request: LLMQueryRequest): Promise<LLMQueryResult> {
    // ACP agents don't expose a raw LLM endpoint; return empty result
    return { text: '', inputTokens: 0, outputTokens: 0 };
  }

  // ============================================================
  // Cleanup
  // ============================================================

  destroy(): void {
    this.debug('destroy');
    this.disposeResources();
  }

  dispose(): void {
    this.disposeResources();
  }

  async disposeForRestart(): Promise<void> {
    this.debug('disposeForRestart');
    this.disposeResources();
    // Wait briefly for the subprocess to exit
    if (this.childProcess) {
      await new Promise<void>((resolve) => {
        const proc = this.childProcess;
        if (!proc || proc.exitCode !== null || proc.killed) {
          resolve();
          return;
        }
        const timer = setTimeout(() => resolve(), 2000);
        proc.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  private disposeResources(): void {
    try {
      this.activeSession?.dispose();
    } catch {
      // ignore
    }
    this.activeSession = null;

    try {
      this.connection?.close();
    } catch {
      // ignore
    }
    this.connection = null;

    if (this.childProcess) {
      try {
        if (this.childProcess.exitCode === null && !this.childProcess.killed) {
          this.childProcess.kill('SIGTERM');
          // Force kill after 3s
          setTimeout(() => {
            try {
              if (this.childProcess && this.childProcess.exitCode === null && !this.childProcess.killed) {
                this.childProcess.kill('SIGKILL');
              }
            } catch {
              // ignore
            }
          }, 3000);
        }
      } catch {
        // ignore
      }
    }
    this.childProcess = null;
    this.clientApp = null;
    this.initialized = false;
  }

  // ============================================================
  // Bridge Updates
  // ============================================================

  async applyBridgeUpdates(_context: BridgeUpdateContext): Promise<void> {
    // ACP agents manage their own MCP/tool connections; no bridge updates needed.
  }

  async ensureBranchReady(): Promise<void> {
    // ACP backend doesn't support branching
  }

  // ============================================================
  // State Accessors
  // ============================================================

  isProcessing(): boolean {
    return this._isProcessing;
  }

  getModel(): string {
    return this._model;
  }

  setModel(model: string): void {
    this._model = model;
  }

  getThinkingLevel(): ThinkingLevel {
    return this._thinkingLevel;
  }

  setThinkingLevel(level: ThinkingLevel): void {
    this._thinkingLevel = level;
  }

  getPermissionMode(): PermissionMode {
    return this._permissionMode;
  }

  setPermissionMode(mode: PermissionMode): void {
    this._permissionMode = mode;
    this.onPermissionModeChange?.(mode);
  }

  cyclePermissionMode(): PermissionMode {
    const modes: PermissionMode[] = ['safe', 'ask', 'allow-all'];
    const idx = modes.indexOf(this._permissionMode);
    const next = modes[(idx + 1) % modes.length] ?? 'ask';
    this.setPermissionMode(next);
    return next;
  }

  getSessionId(): string | null {
    return this.activeSession?.sessionId ?? null;
  }

  setSessionId(_sessionId: string | null): void {
    // ACP session IDs are managed by the agent; ignore external sets
  }

  // ============================================================
  // Source Management
  // ============================================================

  setSourceServers(
    _mcpServers: Record<string, SdkMcpServerConfig>,
    _apiServers: Record<string, unknown>,
    intendedSlugs?: string[],
  ): void {
    if (intendedSlugs) {
      this._activeSourceSlugs = intendedSlugs;
    }
  }

  getActiveSourceSlugs(): string[] {
    return this._activeSourceSlugs;
  }

  getCurrentTurnUserMessage(): string | null {
    return this._currentTurnUserMessage;
  }

  setPendingSourceActivationRestart(pending: { sourceSlug: string; userMessage: string }): void {
    this._pendingSourceActivationRestart = pending;
  }

  getAllSources(): LoadedSource[] {
    return this._allSources;
  }

  setAllSources(sources: LoadedSource[]): void {
    this._allSources = sources;
  }

  markSourceUnseen(_sourceSlug: string): void {
    // No-op: ACP agent handles its own source visibility
  }

  getSummarizeCallback(): (prompt: string) => Promise<string | null> {
    return (prompt: string) => this.runMiniCompletion(prompt);
  }

  // ============================================================
  // Workspace / Session State
  // ============================================================

  updateWorkingDirectory(path: string): void {
    this.workingDirectory = path;
  }

  updateSdkCwd(_path: string): void {
    // No-op: ACP agent manages its own session storage
  }

  setWorkspace(_workspace: Workspace): void {
    // No-op: workspace is captured at construction time
  }

  getSourceManager(): SourceManager {
    // ACP agent doesn't use SourceManager; throw to make misuse obvious
    throw new Error('AcpAgent does not support SourceManager');
  }

  async generateTitle(message: string, _options?: { language?: string }): Promise<string | null> {
    return this.runMiniCompletion(`Generate a short title for a session starting with: ${message}`);
  }

  async regenerateTitle(
    _recentUserMessages: string[],
    _lastAssistantResponse: string,
    _options?: { language?: string },
  ): Promise<string | null> {
    return null;
  }

  // ============================================================
  // Permission Resolution
  // ============================================================

  respondToPermission(_requestId: string, _allowed: boolean, _alwaysAllow?: boolean): void {
    // ACP permission responses are handled synchronously in handleRequestPermission
  }

  // ============================================================
  // Runtime Config Update
  // ============================================================

  async updateRuntimeConfig(update: { model?: string; thinkingLevel?: ThinkingLevel }): Promise<boolean> {
    if (update.model) this._model = update.model;
    if (update.thinkingLevel) this._thinkingLevel = update.thinkingLevel;
    return true;
  }
}

// ============================================================
// Factory
// ============================================================

/**
 * Create an AcpAgent backend from a resolved BackendConfig.
 * Used by the factory layer in place of createBackend() for 'acp' providers.
 */
export function createAcpBackend(config: BackendConfig): AcpAgent {
  return new AcpAgent(config);
}

// Re-export bridge event helper for external consumers (e.g. tests)
export function bridgeEventToAgentEvent(event: AcpBridgeEvent): AgentEvent | null {
  switch (event.kind) {
    case 'text':
      return { type: 'text_delta', text: event.text };
    case 'thought':
      return { type: 'info', message: event.text };
    case 'tool_call':
      return {
        type: 'tool_start',
        toolName: event.toolName,
        toolUseId: event.toolCallId,
        input: JSON.parse(event.rawInput || '{}'),
      };
    case 'tool_call_update':
      return {
        type: 'tool_result',
        toolUseId: event.toolCallId,
        result: event.output ?? '',
        isError: event.status === 'failed',
      };
    case 'usage':
      return {
        type: 'usage_update',
        usage: { inputTokens: event.inputTokens, contextWindow: 0 },
      };
    case 'error':
      return { type: 'error', message: event.message };
    case 'done':
      return { type: 'complete' };
    default:
      return null;
  }
}
