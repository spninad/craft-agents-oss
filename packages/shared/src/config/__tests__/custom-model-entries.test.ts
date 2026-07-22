import { describe, expect, it } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'
import type { LlmConnection } from '../llm-connections.ts'

// ============================================================
// Storage round-trip — per-model display names (CustomModelEntry)
// ============================================================

const STORAGE_MODULE_PATH = pathToFileURL(join(import.meta.dir, '..', 'storage.ts')).href

function setupConfig(llmConnections: LlmConnection[]) {
  const configDir = mkdtempSync(join(tmpdir(), 'craft-agent-custom-model-'))
  const workspaceRoot = join(configDir, 'workspaces', 'my-workspace')
  mkdirSync(workspaceRoot, { recursive: true })

  writeFileSync(
    join(workspaceRoot, 'config.json'),
    JSON.stringify({
      id: 'ws-config-1',
      name: 'My Workspace',
      slug: 'my-workspace',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }, null, 2),
    'utf-8',
  )

  const configPath = join(configDir, 'config.json')
  writeFileSync(
    configPath,
    JSON.stringify({
      workspaces: [{ id: 'ws-1', name: 'My Workspace', rootPath: workspaceRoot, createdAt: Date.now() }],
      activeWorkspaceId: 'ws-1',
      activeSessionId: null,
      defaultLlmConnection: llmConnections[0]?.slug ?? null,
      llmConnections,
    }, null, 2),
    'utf-8',
  )

  function runUpdate(slug: string, updates: Record<string, unknown>): boolean {
    const updatesJson = JSON.stringify(updates)
    const run = Bun.spawnSync([
      process.execPath,
      '--eval',
      `import { updateLlmConnection } from '${STORAGE_MODULE_PATH}'; const ok = updateLlmConnection(${JSON.stringify(slug)}, ${updatesJson}); process.exit(ok ? 0 : 1);`,
    ], {
      env: { ...process.env, CRAFT_CONFIG_DIR: configDir },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    if (run.exitCode !== 0 && run.stderr.toString().trim()) {
      throw new Error(`update subprocess failed:\n${run.stderr.toString()}`)
    }
    return run.exitCode === 0
  }

  function readConnection(slug: string) {
    const config = JSON.parse(readFileSync(configPath, 'utf-8'))
    return config.llmConnections.find((c: { slug: string }) => c.slug === slug)
  }

  return { runUpdate, readConnection }
}

function makeConnection(overrides: Partial<LlmConnection> = {}): LlmConnection {
  return {
    slug: 'custom-test',
    name: 'Hugging Face',
    providerType: 'pi',
    authType: 'api_key',
    baseUrl: 'https://router.huggingface.co/v1',
    createdAt: Date.now(),
    ...overrides,
  } as LlmConnection
}

describe('updateLlmConnection persists per-model display names (CustomModelEntry)', () => {
  it('persists models with per-model display names as objects', () => {
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({
        defaultModel: 'meta-llama/Llama-3.1-8B-Instruct',
        models: [
          { id: 'meta-llama/Llama-3.1-8B-Instruct', name: 'Llama 3.1 8B' },
          { id: 'meta-llama/Llama-3.1-70B-Instruct', name: 'Llama 3.1 70B' },
          { id: 'mistralai/Mistral-7B-Instruct-v0.3' },
        ],
      }),
    ])

    // Update with a new set of models including display names
    expect(runUpdate('custom-test', {
      models: [
        { id: 'meta-llama/Llama-3.1-8B-Instruct', name: 'Llama 3.1 8B' },
        { id: 'meta-llama/Llama-3.1-70B-Instruct', name: 'Llama 3.1 70B' },
        { id: 'Qwen/Qwen2.5-72B-Instruct', name: 'Qwen 2.5 72B' },
      ],
      defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    })).toBe(true)

    const conn = readConnection('custom-test')
    expect(conn.models).toHaveLength(3)
    expect(conn.models[0]).toEqual({ id: 'meta-llama/Llama-3.1-8B-Instruct', name: 'Llama 3.1 8B' })
    expect(conn.models[1]).toEqual({ id: 'meta-llama/Llama-3.1-70B-Instruct', name: 'Llama 3.1 70B' })
    expect(conn.models[2]).toEqual({ id: 'Qwen/Qwen2.5-72B-Instruct', name: 'Qwen 2.5 72B' })
    expect(conn.defaultModel).toBe('Qwen/Qwen2.5-72B-Instruct')
  })

  it('preserves per-model display names when other fields are updated', () => {
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({
        defaultModel: 'model-a',
        models: [
          { id: 'model-a', name: 'Model A' },
          { id: 'model-b', name: 'Model B' },
        ],
      }),
    ])

    // Update an unrelated field — models should be preserved
    expect(runUpdate('custom-test', {
      name: 'Updated Name',
    })).toBe(true)

    const conn = readConnection('custom-test')
    expect(conn.name).toBe('Updated Name')
    expect(conn.models).toHaveLength(2)
    expect(conn.models[0]).toEqual({ id: 'model-a', name: 'Model A' })
    expect(conn.models[1]).toEqual({ id: 'model-b', name: 'Model B' })
  })

  it('supports mixed string and object model entries', () => {
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({
        defaultModel: 'model-a',
        models: ['model-a', 'model-b'],
      }),
    ])

    // Update with mixed entries: bare strings and objects with names/capabilities
    expect(runUpdate('custom-test', {
      models: [
        'model-a',
        { id: 'model-b', name: 'Model B' },
        { id: 'model-c', name: 'Model C', contextWindow: 128000, supportsImages: true },
      ],
    })).toBe(true)

    const conn = readConnection('custom-test')
    expect(conn.models).toHaveLength(3)
    expect(conn.models[0]).toBe('model-a')
    expect(conn.models[1]).toEqual({ id: 'model-b', name: 'Model B' })
    expect(conn.models[2]).toEqual({ id: 'model-c', name: 'Model C', contextWindow: 128000, supportsImages: true })
  })

  it('clears models when set to null', () => {
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({
        defaultModel: 'model-a',
        models: [
          { id: 'model-a', name: 'Model A' },
          { id: 'model-b', name: 'Model B' },
        ],
      }),
    ])

    expect(runUpdate('custom-test', { models: null })).toBe(true)
    const conn = readConnection('custom-test')
    // models is set to null (not undefined) when explicitly cleared
    expect(conn.models).toBeNull()
  })
})
