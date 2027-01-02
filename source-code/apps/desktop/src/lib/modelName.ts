export function displayModelName(model: string | undefined, fallback?: string): string {
  const raw = (model ?? "").trim() || (fallback ?? "").trim() || "The model";
  const tail = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
  return tail.replace(/:free$/i, "").replace(/[_-]+/g, " ").trim() || raw;
}
