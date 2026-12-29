import type { SwarmState, SwarmWorker } from "@uncensoredcode/protocol";
import type { SwarmTaskSpec } from "./prompt";
import { extractJson, toStringArray, truncateText } from "./util";

export function fallbackSwarmTask(goal: string): SwarmTaskSpec {
  const cleanGoal = goal.replace(/\s+/g, " ").trim();
  return {
    id: "t1",
    title: truncateText(cleanGoal || "Complete the goal", 80),
    description: goal,
    role: "implementer",
    files: [],
    acceptance: [`The goal is implemented: ${truncateText(cleanGoal, 160)}`],
    dependsOn: [],
  };
}

export function parseSwarmPlan(text: string): unknown[] {
  const raw = extractJson(text);
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.tasks)) return obj.tasks;
  }
  return [];
}

function hasCycle(specs: SwarmTaskSpec[]): boolean {
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const spec of specs) {
    indegree.set(spec.id, spec.dependsOn.length);
    dependents.set(spec.id, []);
  }
  for (const spec of specs) {
    for (const dep of spec.dependsOn) dependents.get(dep)?.push(spec.id);
  }
  const queue = specs.filter((spec) => (indegree.get(spec.id) ?? 0) === 0).map((spec) => spec.id);
  let visited = 0;
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined) break;
    visited += 1;
    for (const next of dependents.get(id) ?? []) {
      const remaining = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, remaining);
      if (remaining === 0) queue.push(next);
    }
  }
  return visited !== specs.length;
}

export function normalizeSwarmTasks(rawTasks: unknown[], goal: string): SwarmTaskSpec[] {
  const specs: SwarmTaskSpec[] = [];
  const used = new Set<string>();
  let counter = 0;
  for (const raw of rawTasks) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const obj = raw as Record<string, unknown>;
    const title = typeof obj.title === "string" ? obj.title.trim() : "";
    const description = typeof obj.description === "string" ? obj.description.trim() : "";
    if (!title && !description) continue;
    let id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim().replace(/\s+/g, "-").slice(0, 32) : "";
    if (!id || used.has(id)) {
      do {
        counter += 1;
        id = `t${counter}`;
      } while (used.has(id));
    }
    used.add(id);
    const role = typeof obj.role === "string" && obj.role.trim() ? obj.role.trim().slice(0, 40) : "implementer";
    specs.push({
      id,
      title: title || truncateText(description, 80),
      description: description || title,
      role,
      files: toStringArray(obj.files),
      acceptance: toStringArray(obj.acceptance),
      dependsOn: toStringArray(obj.dependsOn),
    });
    if (specs.length >= 12) break;
  }
  if (specs.length === 0) return [fallbackSwarmTask(goal)];
  const ids = new Set(specs.map((spec) => spec.id));
  for (const spec of specs) {
    spec.dependsOn = [...new Set(spec.dependsOn.filter((dep) => ids.has(dep) && dep !== spec.id))];
  }
  if (hasCycle(specs)) {
    for (const spec of specs) spec.dependsOn = [];
  }
  return specs;
}

export function topologicalOrder<T extends { taskId: string; dependsOn: string[] }>(workers: T[]): T[] {
  const known = new Map(workers.map((worker) => [worker.taskId, worker]));
  const emitted = new Set<string>();
  const ordered: T[] = [];
  while (ordered.length < workers.length) {
    let progressed = false;
    for (const worker of workers) {
      if (emitted.has(worker.taskId)) continue;
      const ready = worker.dependsOn.every((dep) => !known.has(dep) || emitted.has(dep));
      if (!ready) continue;
      ordered.push(worker);
      emitted.add(worker.taskId);
      progressed = true;
    }
    if (!progressed) {
      for (const worker of workers) {
        if (emitted.has(worker.taskId)) continue;
        ordered.push(worker);
        emitted.add(worker.taskId);
      }
      break;
    }
  }
  return ordered;
}

export function buildSwarmSummary(swarm: SwarmState, merged: SwarmWorker[]): string {
  const total = swarm.workers.length;
  const mergedCount = merged.length;
  let headline: string;
  if (swarm.status === "done") {
    headline = `Swarm complete: all ${total} worker${total === 1 ? "" : "s"} finished and ${mergedCount} branch${mergedCount === 1 ? " was" : "es were"} merged into the workspace.`;
  } else if (swarm.status === "partial") {
    headline = `Swarm finished partially: ${mergedCount} of ${total} worker branch${total === 1 ? "es" : "es"} merged into the workspace.`;
  } else {
    headline = `Swarm failed: ${mergedCount} of ${total} worker branch${total === 1 ? "es" : "es"} merged into the workspace.`;
  }
  const lines: string[] = [headline, "", `Goal: ${swarm.goal}`, "", "Workers:"];
  for (const worker of swarm.workers) {
    const meta = worker.files.length > 0 ? ` (files: ${worker.files.join(", ")})` : "";
    let line = `- [${worker.status}] ${worker.taskId} ${worker.title}${meta}`;
    if (worker.summary) line += `: ${worker.summary.replace(/\s+/g, " ").slice(0, 400)}`;
    if (worker.error) line += ` ERROR: ${worker.error}`;
    lines.push(line);
  }
  if (swarm.workers.some((worker) => worker.status === "conflict")) {
    lines.push(
      "",
      "A merge conflict occurred during integration. The conflicting merge was aborted so the workspace stays consistent, and unmerged worker branches were cleaned up. Rerun the swarm with narrower tasks or resolve the overlapping files manually.",
    );
  }
  return lines.join("\n");
}
