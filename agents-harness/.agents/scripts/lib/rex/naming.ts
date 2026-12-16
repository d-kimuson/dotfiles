export interface AgentLabelVars {
  worktree: string
  label: string
  name: string
  role: string
  repo: string
  branch: string
}

const PLACEHOLDERS = new Set(Object.keys({
  worktree: true,
  label: true,
  name: true,
  role: true,
  repo: true,
  branch: true,
}))

export function renderAgentLabel(template: string | undefined, vars: AgentLabelVars): string {
  if (!template) return vars.worktree === vars.label ? vars.label : `${vars.worktree}:${vars.label}`
  return template.replace(/\{([^{}]+)\}/g, (_match, key: string) => {
    if (!PLACEHOLDERS.has(key)) throw new Error(`Unknown label template placeholder: {${key}}`)
    return vars[key as keyof AgentLabelVars]
  })
}
