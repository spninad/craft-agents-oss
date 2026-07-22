import { describe, it, expect } from 'bun:test';
import { bridgeEventToAgentEvent } from '../acp-agent.ts';
import type { AcpBridgeEvent } from '../acp/types.ts';

describe('bridgeEventToAgentEvent', () => {
  it('maps text events to text_delta', () => {
    const event: AcpBridgeEvent = { kind: 'text', text: 'hello' };
    const result = bridgeEventToAgentEvent(event);
    expect(result).toEqual({ type: 'text_delta', text: 'hello' });
  });

  it('maps thought events to info', () => {
    const event: AcpBridgeEvent = { kind: 'thought', text: 'thinking...' };
    const result = bridgeEventToAgentEvent(event);
    expect(result).toEqual({ type: 'info', message: 'thinking...' });
  });

  it('maps tool_call events to tool_start', () => {
    const event: AcpBridgeEvent = {
      kind: 'tool_call',
      toolCallId: 'tc-1',
      toolName: 'read_file',
      rawInput: '{"path":"/tmp"}',
    };
    const result = bridgeEventToAgentEvent(event);
    expect(result).toEqual({
      type: 'tool_start',
      toolName: 'read_file',
      toolUseId: 'tc-1',
      input: { path: '/tmp' },
    });
  });

  it('maps tool_call_update with completed status to tool_result', () => {
    const event: AcpBridgeEvent = {
      kind: 'tool_call_update',
      toolCallId: 'tc-1',
      status: 'completed',
      output: 'file contents',
    };
    const result = bridgeEventToAgentEvent(event);
    expect(result).toEqual({
      type: 'tool_result',
      toolUseId: 'tc-1',
      result: 'file contents',
      isError: false,
    });
  });

  it('maps tool_call_update with failed status to tool_result with isError', () => {
    const event: AcpBridgeEvent = {
      kind: 'tool_call_update',
      toolCallId: 'tc-1',
      status: 'failed',
      output: 'error message',
    };
    const result = bridgeEventToAgentEvent(event);
    expect(result).toEqual({
      type: 'tool_result',
      toolUseId: 'tc-1',
      result: 'error message',
      isError: true,
    });
  });

  it('maps usage events to usage_update', () => {
    const event: AcpBridgeEvent = {
      kind: 'usage',
      inputTokens: 500,
      outputTokens: 200,
    };
    const result = bridgeEventToAgentEvent(event);
    expect(result).toEqual({
      type: 'usage_update',
      usage: { inputTokens: 500, contextWindow: 0 },
    });
  });

  it('maps error events to error', () => {
    const event: AcpBridgeEvent = { kind: 'error', message: 'something went wrong' };
    const result = bridgeEventToAgentEvent(event);
    expect(result).toEqual({ type: 'error', message: 'something went wrong' });
  });

  it('maps done events to complete', () => {
    const event: AcpBridgeEvent = { kind: 'done', stopReason: 'stop' };
    const result = bridgeEventToAgentEvent(event);
    expect(result).toEqual({ type: 'complete' });
  });

  it('maps plan events to null (handled via callback, not event stream)', () => {
    const event: AcpBridgeEvent = {
      kind: 'plan',
      plan: { steps: [] },
    } as AcpBridgeEvent;
    // 'plan' is not in the AcpBridgeEvent union's bridgeEventToAgentEvent switch,
    // so it falls through to the default case and returns null
    const result = bridgeEventToAgentEvent(event);
    expect(result).toBeNull();
  });
});
