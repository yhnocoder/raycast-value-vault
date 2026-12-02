import { execFile } from "node:child_process";

const SECURITY = "/usr/bin/security";
const ROOT = "dev-secrets";
const PREFIX = `${ROOT}/`;
const SENSITIVE_KIND = "dev secret";
const PLAIN_KIND = "dev config";
const NOT_FOUND_EXIT_CODE = 44;

export class SecretNotFoundError extends Error {
  constructor(
    readonly group: string | undefined,
    readonly key: string,
  ) {
    super(`${group ? `${group}/` : ""}${key} not found`);
    this.name = "SecretNotFoundError";
  }
}

type RunResult = { stdout: string; stderr: string };

function run(args: string[]): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(SECURITY, args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(Object.assign(error, { stderr }));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function isNotFound(error: unknown): boolean {
  return (error as { code?: unknown })?.code === NOT_FOUND_EXIT_CODE;
}

const service = (group: string | undefined) => (group ? `${PREFIX}${group}` : ROOT);

function parsePasswordLine(stderr: string): string {
  const line = stderr.split("\n").find((l) => l.startsWith("password: "));
  if (line === undefined) {
    throw new Error("Unexpected output from security");
  }
  const rest = line.slice("password: ".length);
  if (rest === "" || rest === "<NULL>") {
    return "";
  }
  const hex = rest.match(/^0x([0-9A-Fa-f]*)/);
  if (hex) {
    return Buffer.from(hex[1], "hex").toString("utf8");
  }
  if (rest.startsWith('"') && rest.endsWith('"')) {
    return rest.slice(1, -1);
  }
  throw new Error("Unexpected output from security");
}

export async function getSecret(group: string | undefined, key: string): Promise<string> {
  try {
    const { stderr } = await run(["find-generic-password", "-s", service(group), "-a", key, "-g"]);
    return parsePasswordLine(stderr);
  } catch (error) {
    if (isNotFound(error)) {
      throw new SecretNotFoundError(group, key);
    }
    throw error;
  }
}

export async function setSecret(group: string | undefined, key: string, value: string, plain = false): Promise<void> {
  await run([
    "add-generic-password",
    "-s",
    service(group),
    "-a",
    key,
    "-w",
    value,
    "-D",
    plain ? PLAIN_KIND : SENSITIVE_KIND,
    "-U",
  ]);
}

export async function deleteSecret(group: string | undefined, key: string): Promise<void> {
  try {
    await run(["delete-generic-password", "-s", service(group), "-a", key]);
  } catch (error) {
    if (!isNotFound(error)) {
      throw error;
    }
  }
}

export type KeychainItem = { group?: string; key: string; plain: boolean };

function readAttribute(block: string, name: string): string | undefined {
  const match = block.match(new RegExp(`^\\s*"${name}"<blob>="(.*)"\\s*$`, "m"));
  return match?.[1];
}

export async function listItems(): Promise<KeychainItem[]> {
  const { stdout } = await run(["dump-keychain"]);
  const items: KeychainItem[] = [];
  const seen = new Set<string>();
  for (const block of stdout.split(/^keychain: /m)) {
    if (!/^class: "genp"\s*$/m.test(block)) {
      continue;
    }
    const svce = readAttribute(block, "svce");
    const acct = readAttribute(block, "acct");
    if (!svce || !acct || (svce !== ROOT && !svce.startsWith(PREFIX))) {
      continue;
    }
    const group = svce === ROOT ? undefined : svce.slice(PREFIX.length);
    const id = `${svce}\u0000${acct}`;
    if (group === "" || seen.has(id)) {
      continue;
    }
    seen.add(id);
    items.push({ group, key: acct, plain: readAttribute(block, "desc") === PLAIN_KIND });
  }
  return items;
}
