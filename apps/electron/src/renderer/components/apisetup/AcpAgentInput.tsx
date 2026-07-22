/**
 * AcpAgentInput - Form for configuring an ACP (Agent Client Protocol) agent connection
 *
 * Collects the subprocess command, args, env, working directory, and optional
 * model hint for spawning an external ACP-compatible agent.
 */

import { useState } from 'react'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { AcpAgentConfig } from '@craft-agent/shared/agent/acp'

export interface AcpAgentSubmitData {
  acpConfig: AcpAgentConfig
  defaultModelDisplayName?: string
}

export type AcpAgentStatus = 'idle' | 'validating' | 'success' | 'error'

export interface AcpAgentInputProps {
  status: AcpAgentStatus
  errorMessage?: string
  onSubmit: (data: AcpAgentSubmitData) => void
  disabled?: boolean
  initialValues?: Partial<AcpAgentConfig> & { defaultModelDisplayName?: string }
}

export function AcpAgentInput({
  status,
  errorMessage,
  onSubmit,
  disabled,
  initialValues,
}: AcpAgentInputProps) {
  const [command, setCommand] = useState(initialValues?.command ?? '')
  const [args, setArgs] = useState((initialValues?.args ?? []).join(' '))
  const [cwd, setCwd] = useState(initialValues?.cwd ?? '')
  const [envText, setEnvText] = useState(
    Object.entries(initialValues?.env ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join('\n'),
  )
  const [name, setName] = useState(initialValues?.name ?? '')
  const [model, setModel] = useState(initialValues?.model ?? '')
  const [defaultModelDisplayName, setDefaultModelDisplayName] = useState(
    initialValues?.defaultModelDisplayName ?? '',
  )
  const [error, setError] = useState<string | null>(null)

  const isDisabled = disabled || status === 'validating'

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!command.trim()) {
      setError('Command is required.')
      return
    }

    // Parse env text (KEY=VALUE per line)
    const env: Record<string, string> = {}
    for (const line of envText.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const eqIdx = trimmed.indexOf('=')
      if (eqIdx === -1) {
        setError(`Invalid env line (expected KEY=VALUE): ${trimmed}`)
        return
      }
      env[trimmed.slice(0, eqIdx).trim()] = trimmed.slice(eqIdx + 1).trim()
    }

    const config: AcpAgentConfig = {
      command: command.trim(),
      args: args.trim() ? args.trim().split(/\s+/) : undefined,
      env: Object.keys(env).length > 0 ? env : undefined,
      cwd: cwd.trim() || undefined,
      name: name.trim() || undefined,
      model: model.trim() || undefined,
    }

    onSubmit({
      acpConfig: config,
      defaultModelDisplayName: defaultModelDisplayName.trim() || undefined,
    })
  }

  return (
    <form id="acp-agent-form" onSubmit={handleSubmit} className="space-y-4">
      {/* Command */}
      <div className="space-y-2">
        <Label htmlFor="acp-command" className="text-muted-foreground font-normal">
          Command <span className="text-foreground/30">· required</span>
        </Label>
        <div className="rounded-md shadow-minimal transition-colors bg-foreground-2 focus-within:bg-background">
          <Input
            id="acp-command"
            type="text"
            value={command}
            onChange={(e) => { setCommand(e.target.value); setError(null) }}
            placeholder="e.g. npx, python, ./my-agent"
            className="border-0 bg-transparent shadow-none"
            disabled={isDisabled}
            autoFocus
          />
        </div>
        <p className="text-xs text-foreground/30">
          The executable used to spawn the ACP agent subprocess.
        </p>
      </div>

      {/* Arguments */}
      <div className="space-y-2">
        <Label htmlFor="acp-args" className="text-muted-foreground font-normal">
          Arguments <span className="text-foreground/30">· optional</span>
        </Label>
        <div className="rounded-md shadow-minimal transition-colors bg-foreground-2 focus-within:bg-background">
          <Input
            id="acp-args"
            type="text"
            value={args}
            onChange={(e) => setArgs(e.target.value)}
            placeholder="e.g. -y @my-agent/cli --acp"
            className="border-0 bg-transparent shadow-none"
            disabled={isDisabled}
          />
        </div>
        <p className="text-xs text-foreground/30">
          Space-separated arguments passed to the command.
        </p>
      </div>

      {/* Working directory */}
      <div className="space-y-2">
        <Label htmlFor="acp-cwd" className="text-muted-foreground font-normal">
          Working Directory <span className="text-foreground/30">· optional</span>
        </Label>
        <div className="rounded-md shadow-minimal transition-colors bg-foreground-2 focus-within:bg-background">
          <Input
            id="acp-cwd"
            type="text"
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            placeholder="Defaults to the session workspace root"
            className="border-0 bg-transparent shadow-none"
            disabled={isDisabled}
          />
        </div>
      </div>

      {/* Environment variables */}
      <div className="space-y-2">
        <Label htmlFor="acp-env" className="text-muted-foreground font-normal">
          Environment Variables <span className="text-foreground/30">· optional</span>
        </Label>
        <Textarea
          id="acp-env"
          value={envText}
          onChange={(e) => setEnvText(e.target.value)}
          placeholder={'KEY=VALUE\nAPI_KEY=sk-...'}
          className="font-mono text-xs min-h-[80px] resize-y"
          disabled={isDisabled}
        />
        <p className="text-xs text-foreground/30">
          One KEY=VALUE per line. These are passed to the agent subprocess.
        </p>
      </div>

      {/* Display name */}
      <div className="space-y-2">
        <Label htmlFor="acp-name" className="text-muted-foreground font-normal">
          Display Name <span className="text-foreground/30">· optional</span>
        </Label>
        <div className="rounded-md shadow-minimal transition-colors bg-foreground-2 focus-within:bg-background">
          <Input
            id="acp-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Friendly name for the connection (defaults to command)"
            className="border-0 bg-transparent shadow-none"
            disabled={isDisabled}
          />
        </div>
      </div>

      {/* Model hint */}
      <div className="space-y-2">
        <Label htmlFor="acp-model" className="text-muted-foreground font-normal">
          Model Hint <span className="text-foreground/30">· optional</span>
        </Label>
        <div className="rounded-md shadow-minimal transition-colors bg-foreground-2 focus-within:bg-background">
          <Input
            id="acp-model"
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="Model ID passed to the agent via session config"
            className="border-0 bg-transparent shadow-none"
            disabled={isDisabled}
          />
        </div>
      </div>

      {/* Default model display name */}
      <div className="space-y-2">
        <Label htmlFor="acp-default-display-name" className="text-muted-foreground font-normal">
          Default Model Display Name <span className="text-foreground/30">· optional</span>
        </Label>
        <div className="rounded-md shadow-minimal transition-colors bg-foreground-2 focus-within:bg-background">
          <Input
            id="acp-default-display-name"
            type="text"
            value={defaultModelDisplayName}
            onChange={(e) => setDefaultModelDisplayName(e.target.value)}
            placeholder="Shown in the model picker instead of the raw model ID"
            className="border-0 bg-transparent shadow-none"
            disabled={isDisabled}
          />
        </div>
      </div>

      {/* Error messages */}
      {error && (
        <p className="text-xs text-destructive">{error}</p>
      )}
      {status === 'error' && errorMessage && (
        <p className="text-sm text-destructive">{errorMessage}</p>
      )}

      {/* Hidden submit button — the parent StepFormLayout provides the visible Continue button */}
      <Button type="submit" className="hidden" disabled={isDisabled} />
    </form>
  )
}
