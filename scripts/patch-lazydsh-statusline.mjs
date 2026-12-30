// Patches the installed lazydsh TUI status row to show Pi-style context /
// speed / tokens / cache-hit stats above the provider/model/directory line.
// Re-run after updating lazydsh (the mise install path is discovered below).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const MARKER = "statParts.push(`🧠 ";
const installsRoot = path.join(os.homedir(), ".local/share/mise/installs/npm-lazydsh");
const candidates = [];
for (const version of fs.readdirSync(installsRoot)) {
  const base = path.join(installsRoot, version, "node_modules/.mise");
  if (!fs.existsSync(base)) continue;
  for (const pkg of fs.readdirSync(base)) {
    if (!pkg.startsWith("lazydsh@")) continue;
    const dist = path.join(base, pkg, "node_modules/lazydsh/dist");
    if (!fs.existsSync(dist)) continue;
    for (const file of fs.readdirSync(dist)) {
      if (/^ui-[0-9a-f]+\.mjs$/.test(file)) candidates.push(path.join(dist, file));
    }
  }
}
if (candidates.length === 0) throw new Error("installed lazydsh ui chunk not found");
const file = candidates.sort().at(-1);
let source = fs.readFileSync(file, "utf8");
if (source.includes(MARKER)) {
  console.log(`already patched: ${file}`);
  process.exit(0);
}

const oldLine = `\t\tconst queued = queue.length ? \` · \${queue.length} queued\` : "";\n\t\tstatus.setText(dim(\`\${safeText(route.provider)} · \${safeText(route.model ?? "no model")} · \${safeText(displayDirectory)}\${queued}\`));`;
const newLine = `\t\tconst queued = queue.length ? \` · \${queue.length} queued\` : "";
\t\tconst dirLine = \`\${safeText(route.provider)} · \${safeText(route.model ?? "no model")}\${stats?.model?.effort ? " · " + safeText(stats.model.effort) : ""} · \${safeText(displayDirectory)}\${queued}\`;
\t\tconst statParts = [];
\t\tconst ctxUsed = stats?.context?.projectedTokens;
\t\tconst ctxCap = stats?.context?.contextWindow;
\t\tif (ctxUsed !== undefined && ctxCap) {
\t\t\tconst pct = Math.min(100, Math.max(0, ctxUsed / ctxCap * 100));
\t\t\tconst filled = Math.round(pct / 100 * 10);
\t\t\tstatParts.push(\`🧠 \${"█".repeat(filled)}\${"░".repeat(10 - filled)} \${Math.floor(pct)}%\`);
\t\t}
\t\tconst measured = stats?.latestSource !== "connection check";
\t\tif (measured && stats?.outputTokensPerSecond !== undefined) statParts.push(\`⚡ \${stats.outputTokensPerSecond.toFixed(1)} tok/s\`);
\t\tif (stats?.totals) {
\t\t\tconst input = stats.totals.uncachedInputTokens + (stats.totals.cacheReadTokens ?? 0) + (stats.totals.cacheWriteTokens ?? 0);
\t\t\tconst tokParts = [];
\t\t\tif (input) tokParts.push(\`↑\${formatTokens(input)}\`);
\t\t\tif (stats.totals.outputTokens) tokParts.push(\`↓\${formatTokens(stats.totals.outputTokens)}\`);
\t\t\tif (stats.totals.cacheReadTokens) tokParts.push(\`R\${formatTokens(stats.totals.cacheReadTokens)}\`);
\t\t\tconst latest = measured ? stats.latest : void 0;
\t\t\tif (latest && latest.cacheReadTokens !== void 0) {
\t\t\t\tconst prompt = latest.inputTokens + latest.cacheReadTokens + (latest.cacheWriteTokens ?? 0);
\t\t\t\tif (prompt > 0) tokParts.push(\`CH\${(latest.cacheReadTokens / prompt * 100).toFixed(1)}%\`);
\t\t\t}
\t\t\tif (tokParts.length) statParts.push(tokParts.join(" "));
\t\t}
\t\tconst windows = stats?.limits?.windows ?? [];
\t\tif (windows.length) statParts.push(windows.map((w) => \`\${w.name.replace(/ limit$/, "")} \${Math.round(w.left)}%\`).join(" · "));
\t\tstatus.setText(dim([...(statParts.length ? [statParts.join(" | ")] : []), dirLine].join("\\n")));`;

if (!source.includes(oldLine)) throw new Error(`status line anchor not found in ${file}`);
source = source.replace(oldLine, newLine);
fs.writeFileSync(file, source);
console.log(`patched: ${file}`);
