import { describe, expect, it } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'
import type { LlmConnection } from '../llm-connections.ts'

// ============================================================
// Storage round-trip — updateLlmConnection persists
// defaultModelDisplayName and acpConfig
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
    name: 'Custom Endpoint',
    providerType: 'pi',
    authType: 'api_key',
    createdAt: Date.now(),
    ...overrides,
  } as LlmConnection
}

describe('updateLlmConnection persists defaultModelDisplayName', () => {
  it('sets defaultModelDisplayName on a connection that did not have one', () => {
    const { runUpdate, readConnection } = setupConfig([makeConnection()])
    expect(runUpdate('custom-test', { defaultModelDisplayName: 'My Custom Model' })).toBe(true)
    expect(readConnection('custom-test').defaultModelDisplayName).toBe('My Custom Model')
  })

  it('overwrites an existing defaultModelDisplayName', () => {
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({ defaultModelDisplayName: 'Old Name' }),
    ])
    expect(runUpdate('custom-test', { defaultModelDisplayName: 'New Name' })).toBe(true)
    expect(readConnection('custom-test').defaultModelDisplayName).toBe('New Name')
  })

  it('preserves existing defaultModelDisplayName when other fields are updated', () => {
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({ defaultModelDisplayName: 'Persisted Name' }),
    ])
    expect(runUpdate('custom-test', { name: 'Renamed Connection' })).toBe(true)
    const updated = readConnection('custom-test')
    expect(updated.name).toBe('Renamed Connection')
    expect(updated.defaultModelDisplayName).toBe('Persisted Name')
  })

  it('clears defaultModelDisplayName when set to null', () => {
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({ defaultModelDisplayName: 'To Clear' }),
    ])
    expect(runUpdate('custom-test', { defaultModelDisplayName: null })).toBe(true)
    // null is persisted as null (explicitly cleared)
    expect(readConnection('custom-test').defaultModelDisplayName).toBeNull()
  })
})

describe('updateLlmConnection persists acpConfig', () => {
  it('sets acpConfig on an ACP connection', () => {
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({
        slug: 'acp-test',
        providerType: 'acp',
        authType: 'none',
      }),
    ])
    const acpConfig = { command: 'npx', args: ['@my-agent/cli'], env: { KEY: 'val' } }
    expect(runUpdate('acp-test', { acpConfig })).toBe(true)
    expect(readConnection('acp-test').acpConfig).toEqual(acpConfig)
  })

  it('preserves existing acpConfig when other fields are updated', () => {
    const acpConfig = { command: 'python', args: ['-m', 'agent'] }
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({
        slug: 'acp-test',
        providerType: 'acp',
        authType: 'none',
        acpConfig,
      } as Partial<LlmConnection>),
    ])
    expect(runUpdate('acp-test', { name: 'Renamed ACP' })).toBe(true)
    const updated = readConnection('acp-test')
    expect(updated.name).toBe('Renamed ACP')
    expect(updated.acpConfig).toEqual(acpConfig)
  })

  it('clears acpConfig when set to null', () => {
    const { runUpdate, readConnection } = setupConfig([
      makeConnection({
        slug: 'acp-test',
        providerType: 'acp',
        authType: 'none',
        acpConfig: { command: 'node' },
      } as Partial<LlmConnection>),
    ])
    expect(runUpdate('acp-test', { acpConfig: null })).toBe(true)
    expect(readConnection('acp-test').acpConfig).toBeNull()
  })
})
