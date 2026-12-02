import { FIELD_NAME_PATTERN } from "./index-store";

export type Pair = { name: string; value: string };

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportError";
  }
}

export function parseImport(text: string): Pair[] {
  const t = text.trim();
  if (t === "") {
    return [];
  }
  return t.startsWith("{") ? parseJson(t) : parseLines(t);
}

function parseValue(raw: string): string | undefined {
  const s = raw.trim();
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end === -1) {
        return undefined;
      }
      out += s.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      i++;
      let closed = false;
      while (i < s.length) {
        const d = s[i];
        if (d === "\\" && i + 1 < s.length) {
          const e = s[i + 1];
          out += '"\\$`'.includes(e) ? e : d + e;
          i += 2;
        } else if (d === '"') {
          closed = true;
          i++;
          break;
        } else {
          out += d;
          i++;
        }
      }
      if (!closed) {
        return undefined;
      }
    } else if (c === "\\" && i + 1 < s.length) {
      out += s[i + 1];
      i += 2;
    } else if (/\s/.test(c)) {
      const rest = s.slice(i).trim();
      if (rest === "" || rest.startsWith("#")) {
        break;
      }
      out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function parseLines(text: string): Pair[] {
  const pairs: Pair[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      return;
    }
    const match = trimmed.match(/^(?:export\s+)?([^=\s]+)\s*=(.*)$/);
    const value = match ? parseValue(match[2]) : undefined;
    if (!match || value === undefined) {
      throw new ImportError(`Invalid line ${index + 1}`);
    }
    pairs.push({ name: match[1], value });
  });
  return normalize(pairs);
}

function parseJson(text: string): Pair[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportError("Invalid JSON");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new ImportError("Invalid JSON");
  }
  const pairs = Object.entries(data).map(([name, value]) => {
    if (typeof value === "string") {
      return { name, value };
    }
    if (typeof value === "number" || typeof value === "boolean") {
      return { name, value: String(value) };
    }
    throw new ImportError(`Unsupported value: ${name}`);
  });
  return normalize(pairs);
}

function normalize(pairs: Pair[]): Pair[] {
  const seen = new Set<string>();
  return pairs.map((pair) => {
    if (!FIELD_NAME_PATTERN.test(pair.name)) {
      throw new ImportError(`Invalid field name: ${pair.name}`);
    }
    const name = pair.name.toLowerCase();
    if (seen.has(name)) {
      throw new ImportError(`Duplicate field: ${name}`);
    }
    if (/[\r\n]/.test(pair.value)) {
      throw new ImportError(`Multi-line value: ${name}`);
    }
    seen.add(name);
    return { name, value: pair.value };
  });
}

const up = (s: string) => s.toUpperCase();

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const envValue = (s: string) => (/^[\w./:@+-]*$/.test(s) ? s : `"${s.replace(/(["\\$`])/g, "\\$1")}"`);

export const formats = {
  env: {
    title: ".env",
    render: (p: Pair[]) => p.map((x) => `${up(x.name)}=${envValue(x.value)}`).join("\n"),
  },
  export: {
    title: "export",
    render: (p: Pair[]) => p.map((x) => `export ${up(x.name)}=${sh(x.value)}`).join("\n"),
  },
  json: {
    title: "JSON",
    render: (p: Pair[]) => JSON.stringify(Object.fromEntries(p.map((x) => [x.name, x.value])), null, 2),
  },
};

export type FormatId = keyof typeof formats;

export const formatIds = Object.keys(formats) as FormatId[];

export function isFormatId(value: string): value is FormatId {
  return value in formats;
}
