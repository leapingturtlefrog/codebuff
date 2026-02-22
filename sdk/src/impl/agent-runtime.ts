import { trackEvent } from '@codebuff/common/analytics'
import { env as clientEnvDefault } from '@codebuff/common/env'
import { getCiEnv } from '@codebuff/common/env-ci'
import { success } from '@codebuff/common/util/error'

import {
  addAgentStep,
  fetchAgentFromDatabase,
  finishAgentRun,
  getUserInfoFromApiKey,
  startAgentRun,
} from './database'
import { promptAiSdk, promptAiSdkStream, promptAiSdkStructured } from './llm'

import type {
  AgentRuntimeDeps,
  AgentRuntimeScopedDeps,
} from '@codebuff/common/types/contracts/agent-runtime'
import type { DatabaseAgentCache } from '@codebuff/common/types/contracts/database'
import type { ClientEnv } from '@codebuff/common/types/contracts/env'
import type { Logger } from '@codebuff/common/types/contracts/logger'

const databaseAgentCache: DatabaseAgentCache = new Map()

export function getAgentRuntimeImpl(
  params: {
    logger?: Logger
    apiKey: string
    clientEnv?: ClientEnv
    /**
     * Override the base URL for all LLM API calls.
     * Use this to point requests at a local OpenAI-compatible server instead of Codebuff cloud.
     * Example: 'http://localhost:11434' (Ollama), 'http://localhost:8080' (LM Studio)
     */
    baseUrl?: string
    /**
     * Default model to use for ALL agents (including sub-agents spawned during a run).
     * When set, this overrides the model field on every agent template fetched from the database.
     * Local agent definitions (passed via agentDefinitions to CodebuffClient) should already
     * have their model set before being passed in.
     */
    defaultModel?: string
  } & Pick<
    AgentRuntimeScopedDeps,
    | 'handleStepsLogChunk'
    | 'requestToolCall'
    | 'requestMcpToolData'
    | 'requestFiles'
    | 'requestOptionalFile'
    | 'sendAction'
    | 'sendSubagentChunk'
  >,
): AgentRuntimeDeps & AgentRuntimeScopedDeps {
  const {
    logger,
    apiKey,
    baseUrl,
    defaultModel,
    clientEnv = clientEnvDefault,
    handleStepsLogChunk,
    requestToolCall,
    requestMcpToolData,
    requestFiles,
    requestOptionalFile,
    sendAction,
    sendSubagentChunk,
  } = params

  // Wrap LLM functions to inject baseUrl into every call so all agent steps (including
  // sub-agents) route to the same endpoint.
  const boundPromptAiSdkStream: typeof promptAiSdkStream = (p) =>
    promptAiSdkStream({ ...p, baseUrl })
  const boundPromptAiSdk: typeof promptAiSdk = (p) =>
    promptAiSdk({ ...p, baseUrl })
  const boundPromptAiSdkStructured = <T>(
    p: Parameters<typeof promptAiSdkStructured<T>>[0],
  ) => promptAiSdkStructured({ ...p, baseUrl })

  // Wrap fetchAgentFromDatabase to apply the defaultModel override.
  // This ensures published agents (e.g. codebuff/commander@1.0.0) fetched from the
  // database also get the inherited model, not just locally-defined agents.
  const boundFetchAgentFromDatabase: typeof fetchAgentFromDatabase = async (p) => {
    const agent = await fetchAgentFromDatabase(p)
    if (agent && defaultModel) {
      return { ...agent, model: defaultModel as typeof agent.model }
    }
    return agent
  }

  return {
    // Environment
    clientEnv,
    ciEnv: getCiEnv(),

    // Database
    getUserInfoFromApiKey,
    fetchAgentFromDatabase: boundFetchAgentFromDatabase,
    startAgentRun,
    finishAgentRun,
    addAgentStep,

    // Billing
    consumeCreditsWithFallback: async () =>
      success({
        chargedToOrganization: false,
      }),

    // LLM
    promptAiSdkStream: boundPromptAiSdkStream,
    promptAiSdk: boundPromptAiSdk,
    promptAiSdkStructured: boundPromptAiSdkStructured,

    // Mutable State
    databaseAgentCache,

    // Analytics
    trackEvent,

    // Other
    logger: logger ?? {
      info: () => {},
      debug: () => {},
      warn: () => {},
      error: () => {},
    },
    fetch: globalThis.fetch,

    // Client (WebSocket)
    handleStepsLogChunk,
    requestToolCall,
    requestMcpToolData,
    requestFiles,
    requestOptionalFile,
    sendAction,
    sendSubagentChunk,

    apiKey,
  }
}
