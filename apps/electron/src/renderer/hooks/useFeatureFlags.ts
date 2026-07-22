import { useState, useEffect } from 'react'

export interface ServerFeatureFlags {
  anthropic: boolean
  developerFeedback: boolean
  craftAgentsCli: boolean
  embeddedServer: boolean
}

const DEFAULT_FLAGS: ServerFeatureFlags = {
  anthropic: false,
  developerFeedback: false,
  craftAgentsCli: false,
  embeddedServer: false,
}

let cachedFlags: ServerFeatureFlags | null = null
let fetchPromise: Promise<ServerFeatureFlags> | null = null

async function fetchFeatureFlags(): Promise<ServerFeatureFlags> {
  if (cachedFlags) return cachedFlags
  if (fetchPromise) return fetchPromise
  fetchPromise = (async () => {
    try {
      const flags = await window.electronAPI.getFeatureFlags()
      cachedFlags = flags
      return flags
    } catch {
      return DEFAULT_FLAGS
    } finally {
      fetchPromise = null
    }
  })()
  return fetchPromise
}

export function useFeatureFlags(): ServerFeatureFlags {
  const [flags, setFlags] = useState<ServerFeatureFlags>(cachedFlags ?? DEFAULT_FLAGS)

  useEffect(() => {
    if (cachedFlags) {
      setFlags(cachedFlags)
      return
    }
    let cancelled = false
    fetchFeatureFlags().then(f => {
      if (!cancelled) setFlags(f)
    })
    return () => { cancelled = true }
  }, [])

  return flags
}
