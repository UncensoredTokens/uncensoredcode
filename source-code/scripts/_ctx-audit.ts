import { toolDefinitionsForMode, TOOL_DEFINITIONS } from "../packages/core/src/tools";
import { buildSystemPrompt, buildSubagentSystemPrompt, buildSwarmWorkerSystemPrompt } from "../packages/core/src/prompt";
import { buildSkillsPrompt, type SkillRecord } from "../packages/core/src/skills";
import { estimateContextTokens } from "../packages/core/src/compaction";
import { UNCENSOREDCODE_COMMANDS as COMMANDS } from "../packages/protocol/src/commands";

const tok = (s: string) => Math.ceil(s.length / 4);
const row = (label: string, s: string) => `${label.padEnd(34)} ${String(s.length).padStart(7)} chars  ~${String(tok(s)).padStart(6)} tok`;

const workspace = "C:\\Users\\Daniel Fernandes\\Desktop\\Silo";

const build = toolDefinitionsForMode("build");
const plan = toolDefinitionsForMode("plan");
const research = ["read", "glob", "grep", "web_search", "web_fetch"].map((n) => TOOL_DEFINITIONS[n as keyof typeof TOOL_DEFINITIONS]);

console.log("=== TOOL SCHEMAS (sent on EVERY request) ===");
for (const t of build) {
  const s = JSON.stringify(t);
  console.log(row(`tool: ${t.name}`, s));
}
console.log(row("TOTAL build tools JSON", JSON.stringify(build)));
console.log(row("TOTAL plan tools JSON", JSON.stringify(plan)));
console.log(row("TOTAL research tools JSON", JSON.stringify(research)));

const sysBuild = buildSystemPrompt("build", workspace);
const sysPlan = buildSystemPrompt("plan", workspace);
console.log("\n=== SYSTEM PROMPT ===");
console.log(row("build system prompt", sysBuild));
console.log(row("plan system prompt", sysPlan));
console.log(row("subagent (research) prompt", buildSubagentSystemPrompt({ title: "Trace auth flow", task: "x".repeat(500), access: "research", workspace, mode: "build" })));
console.log(row("swarm worker prompt", buildSwarmWorkerSystemPrompt({ id: "t1", title: "Add endpoint", description: "d", role: "implementer", files: ["a.ts"], acceptance: ["tests pass"], dependsOn: [] }, workspace, "goal")));

console.log("\n=== SKILLS BLOCK (budgeted separately, appended to system prompt) ===");
const skill = (i: number, len: number): SkillRecord => ({
  id: `skill-${i}`,
  name: `Skill ${i}`,
  description: "Reusable instructions",
  scope: "user",
  path: `/x/skill-${i}/SKILL.md`,
  content: "x".repeat(len),
});
for (const [count, len] of [[1, 2000], [3, 2000], [1, 10000], [5, 10000]] as const) {
  const block = buildSkillsPrompt(Array.from({ length: count }, (_, i) => skill(i, len)));
  console.log(row(`skills: ${count} x ${len} chars`, block));
}

console.log("\n=== BASELINE REQUEST (system + tools, zero history) ===");
const baseMessages = [{ role: "system", content: sysBuild }];
console.log(row("system prompt only", JSON.stringify(baseMessages)));
console.log(row("tools JSON only", JSON.stringify(build)));
console.log("estimateContextTokens(empty history, build tools):", estimateContextTokens(baseMessages, build));

console.log("\n=== FIXED OVERHEAD vs CONTEXT WINDOW ===");
const fixed = tok(sysBuild) + tok(JSON.stringify(build)) + 8 + 6 + 16;
console.log("fixed tokens before any user text:", fixed);
for (const ctx of [8192, 32768, 128000, 200000]) {
  console.log(`  ${String(ctx).padStart(7)} ctx -> ${((fixed / ctx) * 100).toFixed(1)}% of window`);
}

console.log("\n=== OTHER PER-REQUEST CANDIDATES ===");
const cmds = JSON.stringify(COMMANDS ?? []);
console.log(row("command manifest JSON", cmds));
