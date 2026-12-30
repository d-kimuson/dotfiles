import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path, { dirname } from "node:path"
import { diffKeyPaths, formatDryRunReport } from "../dry-run/describe-changes.ts"

type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

type JsonObject = Record<string, JsonValue>

type ModelChoice = {
  readonly provider: string
  readonly modelName: string
  readonly modelId: string
  readonly thinking: string | null
}

type ModelProfiles = Record<string, readonly ModelChoice[]>

export type DeliverPiAgentOptions = {
  readonly dryRun: boolean
  readonly availableProviders?: readonly string[]
}

const SUPPORTED_PROVIDERS = [
  "opencode-go",
  "openai-codex",
  "openrouter",
  "anthropic",
  "zai",
  "xai",
  "fireworks",
] as const

const AGENT_MODEL_PROFILES = {
  hard: ["reviewer"],
  oracle: ["oracle"],
  reasoning: ["researcher"],
  light: ["scout", "delegate"],
} as const

const getPaths = () => {
  const dotfilesRoot = path.join(homedir(), ".local/share/chezmoi")
  const piAgentConfigRoot = path.join(dotfilesRoot, "config/agent/pi-agent")

  return {
    modelProfilesSource: path.join(
      piAgentConfigRoot,
      "model-profiles.json"
    ),
    providersLocal: path.join(piAgentConfigRoot, "providers.local.json"),
    settingsSource: path.join(piAgentConfigRoot, "settings.json"),
    settingsLocal: path.join(piAgentConfigRoot, "settings.local.json"),
    settingsTarget: path.join(homedir(), ".pi/agent/settings.json"),
    modelsSource: path.join(piAgentConfigRoot, "models.json"),
    modelsLocal: path.join(piAgentConfigRoot, "models.local.json"),
    modelsTarget: path.join(homedir(), ".pi/agent/models.json"),
    frontendWorkerTarget: path.join(
      homedir(),
      ".pi/agent/agents/frontend_worker.md"
    ),
  }
}

const isPlainObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const mergeTopLevel = (
  base: JsonObject,
  overlay: JsonObject | null
): JsonObject => {
  if (overlay === null) return base
  return { ...base, ...overlay }
}

const mergeJsonObject = (
  base: JsonObject | undefined,
  overlay: JsonObject | undefined
): JsonObject | undefined => {
  if (base === undefined) return overlay
  if (overlay === undefined) return base
  return { ...base, ...overlay }
}

const mergeModelObjects = (base: JsonObject, overlay: JsonObject): JsonObject => {
  const merged: JsonObject = { ...base, ...overlay }
  const cost = mergeJsonObject(
    isPlainObject(base["cost"]) ? base["cost"] : undefined,
    isPlainObject(overlay["cost"]) ? overlay["cost"] : undefined
  )
  const compat = mergeJsonObject(
    isPlainObject(base["compat"]) ? base["compat"] : undefined,
    isPlainObject(overlay["compat"]) ? overlay["compat"] : undefined
  )

  if (cost !== undefined) merged["cost"] = cost
  if (compat !== undefined) merged["compat"] = compat
  return merged
}

const mergeModelArrays = (
  base: readonly JsonValue[] | undefined,
  overlay: readonly JsonValue[] | undefined
): readonly JsonValue[] | undefined => {
  if (base === undefined) return overlay
  if (overlay === undefined) return base

  const merged = [...base]
  const indexById = new Map<string, number>()

  for (const [index, entry] of merged.entries()) {
    if (isPlainObject(entry) && typeof entry["id"] === "string") {
      indexById.set(entry["id"], index)
    }
  }

  for (const entry of overlay) {
    if (!isPlainObject(entry) || typeof entry["id"] !== "string") {
      merged.push(entry)
      continue
    }

    const existingIndex = indexById.get(entry["id"])
    if (existingIndex === undefined) {
      indexById.set(entry["id"], merged.length)
      merged.push(entry)
      continue
    }

    const existing = merged[existingIndex]
    merged[existingIndex] = isPlainObject(existing)
      ? mergeModelObjects(existing, entry)
      : entry
  }

  return merged
}

const mergeObjectOverrides = (
  base: JsonObject | undefined,
  overlay: JsonObject | undefined,
  mergeEntry: (base: JsonObject, overlay: JsonObject) => JsonObject
): JsonObject | undefined => {
  if (base === undefined) return overlay
  if (overlay === undefined) return base

  const merged: JsonObject = { ...base }
  for (const [name, override] of Object.entries(overlay)) {
    const existing = merged[name]
    merged[name] = isPlainObject(existing) && isPlainObject(override)
      ? mergeEntry(existing, override)
      : override
  }
  return merged
}

const mergeModelOverrides = (
  base: JsonObject | undefined,
  overlay: JsonObject | undefined
): JsonObject | undefined => {
  return mergeObjectOverrides(base, overlay, mergeModelObjects)
}

const mergeProviderConfig = (base: JsonObject, overlay: JsonObject): JsonObject => {
  const baseModels = Array.isArray(base["models"]) ? base["models"] : undefined
  const overlayModels = Array.isArray(overlay["models"]) ? overlay["models"] : undefined
  const baseOverrides = isPlainObject(base["modelOverrides"])
    ? base["modelOverrides"]
    : undefined
  const overlayOverrides = isPlainObject(overlay["modelOverrides"])
    ? overlay["modelOverrides"]
    : undefined

  const merged: JsonObject = { ...base, ...overlay }
  const headers = mergeJsonObject(
    isPlainObject(base["headers"]) ? base["headers"] : undefined,
    isPlainObject(overlay["headers"]) ? overlay["headers"] : undefined
  )
  const compat = mergeJsonObject(
    isPlainObject(base["compat"]) ? base["compat"] : undefined,
    isPlainObject(overlay["compat"]) ? overlay["compat"] : undefined
  )
  const models = mergeModelArrays(baseModels, overlayModels)
  const modelOverrides = mergeModelOverrides(baseOverrides, overlayOverrides)

  if (headers !== undefined) merged["headers"] = headers
  if (compat !== undefined) merged["compat"] = compat
  if (models !== undefined) merged["models"] = models
  if (modelOverrides !== undefined) merged["modelOverrides"] = modelOverrides
  return merged
}

const mergeModelsConfig = (
  base: JsonObject,
  overlay: JsonObject | null
): JsonObject => {
  if (overlay === null) return base

  const baseProviders = isPlainObject(base["providers"])
    ? base["providers"]
    : {}
  const overlayProviders = isPlainObject(overlay["providers"])
    ? overlay["providers"]
    : {}
  const providers: JsonObject = { ...baseProviders }

  for (const [providerName, providerConfig] of Object.entries(overlayProviders)) {
    const existing = providers[providerName]
    providers[providerName] = isPlainObject(existing) && isPlainObject(providerConfig)
      ? mergeProviderConfig(existing, providerConfig)
      : providerConfig
  }

  return {
    ...base,
    ...overlay,
    providers,
  }
}

const mergeSubagentsConfig = (
  base: JsonObject | undefined,
  overlay: JsonObject | undefined
): JsonObject | undefined => {
  if (base === undefined) return overlay
  if (overlay === undefined) return base

  const agentOverrides = mergeObjectOverrides(
    isPlainObject(base["agentOverrides"]) ? base["agentOverrides"] : undefined,
    isPlainObject(overlay["agentOverrides"]) ? overlay["agentOverrides"] : undefined,
    mergeTopLevel
  )
  const merged: JsonObject = { ...base, ...overlay }
  if (agentOverrides !== undefined) merged["agentOverrides"] = agentOverrides
  return merged
}

const mergeSettingsConfig = (
  base: JsonObject,
  overlay: JsonObject | null
): JsonObject => {
  if (overlay === null) return base

  const subagents = mergeSubagentsConfig(
    isPlainObject(base["subagents"]) ? base["subagents"] : undefined,
    isPlainObject(overlay["subagents"]) ? overlay["subagents"] : undefined
  )
  const merged: JsonObject = { ...base, ...overlay }
  if (subagents !== undefined) merged["subagents"] = subagents
  return merged
}

const readOptionalText = async (filePath: string): Promise<string | null> => {
  try {
    return await readFile(filePath, "utf-8")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null
    }
    throw err
  }
}

/** 上書き対象の既存ファイルは壊れていても配布を止めないため、解釈できなければ null を返す */
const tryParseJsonObject = (content: string): JsonObject | null => {
  try {
    const parsed = JSON.parse(content) as unknown
    return isPlainObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

const readJsonObject = async (filePath: string): Promise<JsonObject> => {
  const content = await readFile(filePath, "utf-8")
  let parsed: unknown
  try {
    parsed = JSON.parse(content) as unknown
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${(err as Error).message}`)
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`Expected JSON object in ${filePath}`)
  }
  return parsed
}

const readOptionalJsonObject = async (
  filePath: string
): Promise<JsonObject | null> => {
  const content = await readOptionalText(filePath)
  if (content === null) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(content) as unknown
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${(err as Error).message}`)
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`Expected JSON object in ${filePath}`)
  }
  return parsed
}

const parseProviderName = (value: unknown, source: string): string => {
  if (typeof value !== "string") {
    throw new Error(`Expected provider name string in ${source}`)
  }
  if (!SUPPORTED_PROVIDERS.includes(value as (typeof SUPPORTED_PROVIDERS)[number])) {
    throw new Error(
      `Unsupported provider in ${source}: ${value}. Supported providers: ${SUPPORTED_PROVIDERS.join(", ")}`
    )
  }
  return value
}

const readLocalProviders = async (
  filePath: string
): Promise<readonly string[] | null> => {
  const config = await readOptionalJsonObject(filePath)
  if (config === null) return null

  const providers = config["availableProviders"]
  if (!Array.isArray(providers)) {
    throw new Error(`Expected availableProviders array in ${filePath}`)
  }

  return providers.map((provider) => parseProviderName(provider, filePath))
}

const resolveAvailableProviders = async (
  filePath: string,
  cliProviders: readonly string[] | undefined
): Promise<readonly string[]> => {
  if (cliProviders !== undefined) {
    return cliProviders.map((provider) => parseProviderName(provider, "--providers"))
  }

  const localProviders = await readLocalProviders(filePath)
  return localProviders ?? SUPPORTED_PROVIDERS
}

const parseModelChoice = (value: unknown, source: string): ModelChoice => {
  if (typeof value !== "string") {
    throw new Error(`Expected model profile entry string in ${source}`)
  }

  const [modelId, thinking, ...extraParts] = value.split(":")
  if (
    modelId === undefined ||
    extraParts.length > 0 ||
    modelId.trim() === "" ||
    thinking === ""
  ) {
    throw new Error(
      `Expected model profile entry format provider/model or provider/model:thinking in ${source}: ${value}`
    )
  }

  const slashIndex = modelId.indexOf("/")
  if (slashIndex <= 0 || slashIndex === modelId.length - 1) {
    throw new Error(
      `Expected model id format provider/model in ${source}: ${value}`
    )
  }

  return {
    provider: modelId.slice(0, slashIndex),
    modelName: modelId.slice(slashIndex + 1),
    modelId,
    thinking: thinking ?? null,
  }
}

const readModelProfiles = async (filePath: string): Promise<ModelProfiles> => {
  const raw = await readJsonObject(filePath)
  const profiles: Record<string, readonly ModelChoice[]> = {}

  for (const [profileName, entries] of Object.entries(raw)) {
    // Allow underscore-prefixed keys (e.g. "_comment") as non-profile notes.
    // JSON has no comments, and this keeps campaign/temporary notes next to
    // the profiles without breaking delivery.
    if (profileName.startsWith("_")) continue
    if (!Array.isArray(entries)) {
      throw new Error(`Expected array for model profile ${profileName} in ${filePath}`)
    }
    profiles[profileName] = entries.map((entry) =>
      parseModelChoice(entry, `${filePath}.${profileName}`)
    )
  }

  return profiles
}

const getProfileChoices = (
  profiles: ModelProfiles,
  profileName: string
): readonly ModelChoice[] => {
  const choices = profiles[profileName]
  if (choices !== undefined) return choices

  throw new Error(`Missing model profile: ${profileName}`)
}

const filterProfileChoices = (
  profiles: ModelProfiles,
  profileName: string,
  availableProviders: readonly string[]
): readonly ModelChoice[] => {
  const choices = getProfileChoices(profiles, profileName).filter((choice) =>
    availableProviders.includes(choice.provider)
  )

  if (choices.length === 0) {
    throw new Error(
      `No models remain for profile ${profileName}. Available providers: ${availableProviders.join(", ")}`
    )
  }

  return choices
}

const firstChoice = (
  choices: readonly ModelChoice[],
  profileName: string
): ModelChoice => {
  const choice = choices[0]
  if (choice === undefined) {
    throw new Error(`No models remain for profile ${profileName}`)
  }
  return choice
}

const getThinking = (choice: ModelChoice, profileName: string): string => {
  if (choice.thinking !== null) return choice.thinking
  throw new Error(`Missing thinking level for profile ${profileName}: ${choice.modelId}`)
}

// Thinking levels in model-profiles.json must stay within pi-subagents' known set
// (off/minimal/low/medium/high/xhigh/max): applyThinkingSuffix detects an existing
// suffix via a fixed THINKING_LEVELS list, so provider-specific names (e.g. "hard")
// get appended twice (provider/model:hard:hard) and are rejected by the gateway.
// See docs/coding-agents.md for the upstream issue context.

const buildAgentModelConfig = (
  choices: readonly ModelChoice[],
  profileName: string
): JsonObject => {
  // pi-subagents removed fallbackModels: only the first available choice is
  // used. Later profile entries remain as priority candidates for provider
  // filtering, not as emitted fallbacks.
  const primary = firstChoice(choices, profileName)
  const thinking = getThinking(primary, profileName)
  return {
    model: primary.modelId,
    thinking,
  }
}

const buildGeneratedSettings = (
  profiles: ModelProfiles,
  availableProviders: readonly string[]
): JsonObject => {
  const scoped = filterProfileChoices(profiles, "scoped", availableProviders)
  const medium = filterProfileChoices(profiles, "medium", availableProviders)
  const defaultChoice = firstChoice(medium, "medium")
  const defaultThinkingLevel = getThinking(defaultChoice, "medium")
  const agentOverrides: JsonObject = {}

  for (const [profileName, agentNames] of Object.entries(AGENT_MODEL_PROFILES)) {
    const choices = filterProfileChoices(profiles, profileName, availableProviders)
    for (const agentName of agentNames) {
      agentOverrides[agentName] = buildAgentModelConfig(choices, profileName)
    }
  }

  return {
    defaultProvider: defaultChoice.provider,
    defaultModel: defaultChoice.modelName,
    defaultThinkingLevel,
    enabledModels: scoped.map((choice) => choice.modelId),
    subagents: {
      agentOverrides,
    },
  }
}

const materializeSettingsConfig = async (
  sourcePath: string,
  localPath: string,
  targetPath: string,
  generated: JsonObject,
  dryRun: boolean
): Promise<void> => {
  const base = await readJsonObject(sourcePath)
  const local = await readOptionalJsonObject(localPath)
  const built = mergeSettingsConfig(mergeSettingsConfig(base, generated), local)

  const targetContent = await readOptionalText(targetPath)
  const targetExists = targetContent !== null
  const output = JSON.stringify(built, null, 2) + "\n"

  if (dryRun) {
    const current = targetContent === null ? null : tryParseJsonObject(targetContent)
    console.log(formatDryRunReport(targetPath, diffKeyPaths(current, built)))
    return
  }

  await mkdir(dirname(targetPath), { recursive: true })
  await writeFile(targetPath, output, "utf-8")
  console.log(`${targetExists ? "Updated" : "Created"}: ${targetPath}`)
}

const countModelEntries = (config: JsonObject): number => {
  const providers = isPlainObject(config["providers"]) ? config["providers"] : {}
  let count = 0
  for (const providerConfig of Object.values(providers)) {
    if (isPlainObject(providerConfig) && Array.isArray(providerConfig["models"])) {
      count += providerConfig["models"].length
    }
  }
  return count
}

const materializeModelsConfig = async (
  sourcePath: string,
  localPath: string,
  targetPath: string,
  dryRun: boolean
): Promise<void> => {
  const managed = await readJsonObject(sourcePath)
  const target = await readOptionalJsonObject(targetPath)
  const local = await readOptionalJsonObject(localPath)
  const built = mergeModelsConfig(mergeModelsConfig(target ?? {}, managed), local)

  const targetExists = target !== null
  const output = JSON.stringify(built, null, 2) + "\n"

  if (dryRun) {
    console.log(`  [dry-run] Would merge into: ${targetPath}`)
    console.log(`  [dry-run] Model entries after merge: ${countModelEntries(built)}`)
    return
  }

  await mkdir(dirname(targetPath), { recursive: true })
  await writeFile(targetPath, output, "utf-8")
  console.log(`${targetExists ? "Updated" : "Created"}: ${targetPath}`)
}

const removeManagedFrontendWorker = async (
  targetPath: string,
  dryRun: boolean
): Promise<void> => {
  if (dryRun) {
    console.log(`  [dry-run] Would remove: ${targetPath}`)
    return
  }

  await rm(targetPath, { force: true })
  console.log(`Removed if present: ${targetPath}`)
}

export const deliverPiAgentConfig = async (
  options: DeliverPiAgentOptions
): Promise<void> => {
  if (options.dryRun) {
    console.log("[dry-run mode]")
  }

  const paths = getPaths()
  const profiles = await readModelProfiles(paths.modelProfilesSource)
  const availableProviders = await resolveAvailableProviders(
    paths.providersLocal,
    options.availableProviders
  )

  console.log(`Available providers: ${availableProviders.join(", ")}`)

  console.log("\npi-agent settings")
  await materializeSettingsConfig(
    paths.settingsSource,
    paths.settingsLocal,
    paths.settingsTarget,
    buildGeneratedSettings(profiles, availableProviders),
    options.dryRun
  )

  console.log("\npi-agent models")
  await materializeModelsConfig(
    paths.modelsSource,
    paths.modelsLocal,
    paths.modelsTarget,
    options.dryRun
  )

  console.log("\npi-agent frontend_worker")
  await removeManagedFrontendWorker(paths.frontendWorkerTarget, options.dryRun)

  console.log("\nDone.")
}
