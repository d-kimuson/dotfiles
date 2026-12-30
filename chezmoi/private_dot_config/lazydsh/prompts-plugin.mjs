// lazydsh DSH plugin: exposes Pi prompt templates (~/.pi/agent/prompts/*.md,
// <cwd>/.pi/prompts/*.md, and <cwd>/.agents/prompts/*.md) as slash commands.
// Each command substitutes $ARGUMENTS / $1 ... and submits the prompt as a
// user message.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";

export const name = "lazydsh-prompts";
export const inject = ["commands"];

const COMMAND_NAME = /^[a-z][a-z0-9_-]*$/;

function parseFrontmatter(text) {
  let body = text;
  const description = "";
  let argumentHint;
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { body: text.trim(), description, argumentHint };
  body = text.slice(match[0].length);
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const raw = line.slice(colon + 1).trim();
    let value = raw;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    fields[key] = value;
  }
  return {
    body: body.trim(),
    description: fields.description ?? "",
    argumentHint: fields["argument-hint"] ?? fields.argumentHint,
  };
}

function parseArgs(input) {
  const args = [];
  let current = "";
  let hasToken = false;
  let quote = null;
  for (const char of input) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if ((char === '"' || char === "'") && !hasToken) {
      quote = char;
      hasToken = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (hasToken) {
        args.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }
    current += char;
    hasToken = true;
  }
  if (hasToken) args.push(current);
  return args;
}

export function substituteArgs(content, rawInput) {
  const args = parseArgs(rawInput);
  const all = rawInput.trim();
  return content.replace(
    /\$\{(\d+|ARGUMENTS|@):-([^}]*)\}|\$(ARGUMENTS|@|\d+)/g,
    (_match, defaultTarget, defaultValue, simple) => {
      if (defaultTarget !== undefined) {
        const value =
          defaultTarget === "ARGUMENTS" || defaultTarget === "@"
            ? all
            : (args[Number(defaultTarget) - 1] ?? "");
        return value || defaultValue;
      }
      if (simple === "ARGUMENTS" || simple === "@") return all;
      return args[Number(simple) - 1] ?? "";
    },
  );
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function loadPrompts(cwd) {
  const dirs = [
    join(homedir(), ".pi", "agent", "prompts"),
    join(cwd, ".pi", "prompts"),
    join(cwd, ".agents", "prompts"),
  ];
  const prompts = new Map();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      if (!entry.name.endsWith(".md")) continue;
      const commandName = basename(entry.name, ".md");
      if (!COMMAND_NAME.test(commandName)) continue;
      try {
        const parsed = parseFrontmatter(readFileSync(join(dir, entry.name), "utf8"));
        if (!parsed.body) continue;
        prompts.set(commandName, parsed);
      } catch {
        // Unreadable prompt files are skipped.
      }
    }
  }
  return prompts;
}

export function apply(ctx, config = {}) {
  const cwd = typeof config.cwd === "string" && config.cwd ? config.cwd : process.cwd();
  const prompts = loadPrompts(cwd);
  for (const [commandName, prompt] of prompts) {
    ctx.effect(
      () =>
        ctx.commands.register({
          name: commandName,
          description: prompt.description || `Run the ${commandName} prompt`,
          ...(prompt.argumentHint ? { input: { hint: prompt.argumentHint } } : {}),
          handler: ({ agent, rawInput }) => {
            const text = substituteArgs(prompt.body, rawInput ?? "");
            const message = deepFreeze({
              id: randomUUID(),
              role: "user",
              content: [{ type: "text", text }],
              source: { kind: "user" },
            });
            agent.followup(message);
            return { kind: "success", text: "" };
          },
        }),
      `lazydsh-prompts: ${commandName}`,
    );
  }
}
