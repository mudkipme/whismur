import type { MindmapNode } from "@/api";
import { formatTimestamp } from "@/lib/format";

const BRANCH_COLORS = ["#4361C2", "#087E8B", "#8854B8", "#B76519", "#B34470"];
const NODE_WIDTH = 232;
const NODE_HEIGHT = 92;
const COLUMN_STEP = 286;
const ROW_STEP = 112;
const PADDING = 24;

interface PlacedNode {
  id: string;
  node: MindmapNode;
  x: number;
  y: number;
  branch: number;
  parentId: string | null;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function wrapLabel(label: string, maxLines = 3): string[] {
  const chars = Array.from(label);
  const hasNonAscii = chars.some((ch) => ch.charCodeAt(0) > 127);
  const maxChars = hasNonAscii ? 12 : 24;

  if (hasNonAscii) {
    const lines: string[] = [];
    for (let i = 0; i < chars.length && lines.length < maxLines; i += maxChars) {
      let chunk = chars.slice(i, i + maxChars).join("");
      if (lines.length === maxLines - 1 && i + maxChars < chars.length) {
        chunk = `${chunk.slice(0, -1)}…`;
      }
      lines.push(chunk);
    }
    return lines;
  }

  const words = label.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      if (lines.length === maxLines) {
        const last = lines[maxLines - 1]!;
        lines[maxLines - 1] = last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
        return lines;
      }
      current = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
    } else {
      lines.push(word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word);
      if (lines.length === maxLines) return lines;
      current = "";
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

/** Deterministic, self-contained SVG export that opens cleanly in browsers and design tools without external CSS. */
export function renderMindmapSvg(root: MindmapNode): string {
  const items: PlacedNode[] = [];
  let row = 0;

  const place = (node: MindmapNode, id: string, depth: number, branch: number, parentId: string | null) => {
    const start = row;
    if (node.children.length > 0) {
      node.children.forEach((child, index) => {
        place(child, `${id}.${index}`, depth + 1, depth === 0 ? index : branch, id);
      });
    } else {
      row += 1;
    }
    const y = ((start + row - 1) * ROW_STEP) / 2 + PADDING;
    items.push({ id, node, x: PADDING + depth * COLUMN_STEP, y, branch, parentId });
  };

  place(root, "0", 0, 0, null);
  const width = Math.max(...items.map((item) => item.x + NODE_WIDTH), NODE_WIDTH) + PADDING;
  const height = Math.max(row * ROW_STEP + PADDING * 2, NODE_HEIGHT + PADDING * 2);
  const byId = new Map(items.map((item) => [item.id, item]));

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="#FFFFFF"/>`,
  ];

  for (const item of items) {
    if (!item.parentId) continue;
    const parent = byId.get(item.parentId);
    if (!parent) continue;
    const ax = parent.x + NODE_WIDTH;
    const ay = parent.y + NODE_HEIGHT / 2;
    const bx = item.x;
    const by = item.y + NODE_HEIGHT / 2;
    const color = BRANCH_COLORS[item.branch % BRANCH_COLORS.length]!;
    parts.push(`<path d="M ${ax} ${ay} C ${ax + 28} ${ay}, ${bx - 28} ${by}, ${bx} ${by}" stroke="${color}" stroke-width="2" fill="none"/>`);
  }

  for (const item of items) {
    const color = item.parentId === null ? "#452783" : BRANCH_COLORS[item.branch % BRANCH_COLORS.length]!;
    const fill = item.parentId === null ? "#F3EEFF" : "#F7F8FC";
    const hasTime = item.parentId !== null && item.node.time != null;
    const lines = wrapLabel(item.node.label, hasTime ? 2 : 3);
    const weight = item.parentId === null ? "600" : "500";
    parts.push(`<g><title>${escapeXml(item.node.label)}</title>`);
    parts.push(`<rect x="${item.x}" y="${item.y}" width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="14" fill="${fill}" stroke="${color}" stroke-width="1.5"/>`);
    lines.forEach((line, index) => {
      parts.push(
        `<text x="${item.x + 14}" y="${item.y + 27 + index * 21}" font-family="system-ui,-apple-system,sans-serif" font-size="14" font-weight="${weight}" fill="#1E2433">${escapeXml(line)}</text>`,
      );
    });
    if (hasTime) {
      const count = item.node.segments?.length ?? 0;
      const meta = count > 1 ? `${formatTimestamp(item.node.time!)} · ${count} sources` : formatTimestamp(item.node.time!);
      parts.push(
        `<text x="${item.x + 14}" y="${item.y + NODE_HEIGHT - 13}" font-family="ui-monospace,SFMono-Regular,monospace" font-size="11" fill="#64748B">${escapeXml(meta)}</text>`,
      );
    }
    parts.push("</g>");
  }

  parts.push("</svg>");
  return parts.join("");
}
