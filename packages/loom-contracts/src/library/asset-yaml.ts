import type { LoomPersonalAsset } from "../ipc.js";

export interface AssetMetadataYamlFields {
  name: string;
  description: string;
  tags: string[];
  style: string;
  usage: string;
}

const KNOWN_KEYS = new Set<keyof AssetMetadataYamlFields>(["name", "description", "tags", "style", "usage"]);

function yamlScalar(value: string): string {
  const clean = value.replace(/\r\n/g, "\n");
  if (!clean) return '""';
  if (clean.includes("\n")) {
    const indented = clean
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");
    return `|\n${indented}`;
  }
  if (/[:#[\]{}&*!|>'"%@`\n]/.test(clean) || /^\s|\s$/.test(clean) || /^[-?]/.test(clean)) {
    return JSON.stringify(clean);
  }
  return clean;
}

function unquoteYaml(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseInlineList(raw: string): string[] {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (quote) {
      current += ch;
      if (ch === quote && inner[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ",") {
      const cleaned = unquoteYaml(current);
      if (cleaned) items.push(cleaned);
      current = "";
      continue;
    }
    current += ch;
  }
  const tail = unquoteYaml(current);
  if (tail) items.push(tail);
  return items;
}

/** Formats editable metadata fields of a personal asset into clean, human-readable YAML. */
export function assetMetadataYaml(
  asset: Pick<LoomPersonalAsset, "name" | "description" | "tags" | "style" | "usage">,
  options?: { includeStyle?: boolean },
): string {
  const tagsBlock =
    asset.tags.length > 0 ? `\n${asset.tags.map((tag) => `  - ${yamlScalar(tag)}`).join("\n")}` : " []";
  const includeStyle = options?.includeStyle !== false || Boolean(asset.style?.trim());
  return [
    `name: ${yamlScalar(asset.name ?? "")}`,
    `description: ${yamlScalar(asset.description ?? "")}`,
    `tags:${tagsBlock}`,
    ...(includeStyle ? [`style: ${yamlScalar(asset.style ?? "")}`] : []),
    `usage: ${yamlScalar(asset.usage ?? "")}`,
    "",
  ].join("\n");
}

/** Parses and validates edited YAML back into a partial personal-asset metadata patch. */
export function parseAssetMetadataYaml(
  raw: string,
): { ok: true; value: Partial<AssetMetadataYamlFields> } | { ok: false; error: string } {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const result: Partial<AssetMetadataYamlFields> = {};
  let index = 0;

  while (index < lines.length) {
    const line = lines[index]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      index += 1;
      continue;
    }
    if (/^\s/.test(line)) {
      return { ok: false, error: `第 ${index + 1} 行缩进异常` };
    }
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) {
      return { ok: false, error: `第 ${index + 1} 行缺少键名或冒号` };
    }
    const key = line.slice(0, colonIdx).trim() as keyof AssetMetadataYamlFields;
    if (!KNOWN_KEYS.has(key)) {
      return { ok: false, error: `不支持的字段 "${key}"（仅支持 name / description / tags / style / usage）` };
    }
    const rest = line.slice(colonIdx + 1).trim();

    if (key === "tags") {
      if (rest.startsWith("[") && rest.endsWith("]")) {
        result.tags = parseInlineList(rest);
        index += 1;
        continue;
      }
      if (rest && rest !== "null") {
        return { ok: false, error: `第 ${index + 1} 行 tags 必须是列表或 []` };
      }
      const items: string[] = [];
      index += 1;
      while (index < lines.length) {
        const nextLine = lines[index]!;
        const nextTrimmed = nextLine.trim();
        if (!nextTrimmed || nextTrimmed.startsWith("#")) {
          index += 1;
          continue;
        }
        const itemMatch = nextLine.match(/^\s*-\s*(.*)$/);
        if (!itemMatch) break;
        const item = unquoteYaml(itemMatch[1]!);
        if (item) items.push(item);
        index += 1;
      }
      result.tags = items;
      continue;
    }

    if (rest === "|" || rest === ">") {
      const blockLines: string[] = [];
      let baseIndent: number | null = null;
      index += 1;
      while (index < lines.length) {
        const nextLine = lines[index]!;
        if (!nextLine.trim()) {
          blockLines.push("");
          index += 1;
          continue;
        }
        const indentMatch = nextLine.match(/^(\s+)/);
        if (!indentMatch) break;
        if (baseIndent === null) baseIndent = indentMatch[1]!.length;
        blockLines.push(nextLine.slice(Math.min(baseIndent, indentMatch[1]!.length)));
        index += 1;
      }
      while (blockLines.length > 0 && blockLines.at(-1) === "") blockLines.pop();
      const joined = rest === ">" ? blockLines.join(" ").trim() : blockLines.join("\n");
      result[key] = joined;
      continue;
    }

    result[key] = rest === "null" ? "" : unquoteYaml(rest);
    index += 1;
  }

  if (result.name !== undefined && !result.name.trim()) {
    return { ok: false, error: "name 不能为空" };
  }
  return { ok: true, value: result };
}
