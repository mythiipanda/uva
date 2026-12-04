import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const configPath = path.join(path.dirname(scriptPath), "agent-rules.config.json");

const RULE_ORDER = [
  "no-tracked-artifacts",
  "no-emoji-in-source",
  "no-raw-colors",
  "no-unauthorized-raw-buttons",
  "markdown-script-names",
];

const RULE_HELP = {
  "no-tracked-artifacts": {
    summary: "Git-tracked files must not be generated output, worker scratch, secrets, caches, logs, or numeric dump files.",
    scope: "Every path reported by git ls-files, or every path supplied through --files-file.",
    remediation: "Untrack the file, keep it ignored, and regenerate it locally. Curated source data belongs in an intentional data path; ephemeral evidence belongs in an ignored artifact directory.",
  },
  "no-emoji-in-source": {
    summary: "UI/source files must not use emoji or pictographic symbols as icons or decoration.",
    scope: "src TypeScript, TSX, and CSS files plus index.html. Copyright, registered, and trademark signs are treated as legal text, not emoji.",
    remediation: "Use a Lucide icon or an existing system primitive. Keep ordinary punctuation and legally required attribution text.",
  },
  "no-raw-colors": {
    summary: "Screen and UI components must not introduce raw hex, rgb/rgba, or hsl/hsla color literals.",
    scope: "src/ui, src/components, src/App.tsx, and src/main.tsx. Explicit domain exceptions live in scripts/agent-rules.config.json with reasons.",
    remediation: "Use token-backed Tailwind utilities or shared constants. If the color is genuinely cartographic or part of a shared visual-effect primitive, centralize it and add a reasoned allowlist entry.",
  },
  "no-unauthorized-raw-buttons": {
    summary: "Screen UI should compose shared button/control primitives instead of adding new raw lowercase <button> elements.",
    scope: "TSX files under src/ui and src/components. Primitive, control, map, minimap, touch, and canvas-like layers listed in scripts/agent-rules.config.json are exempt only within their stated scope.",
    remediation: "Use Button/ButtonLink or the smallest suitable shared control. If the interaction is genuinely a primitive or canvas-like layer, add a narrow allowlist entry with a reason.",
  },
  "markdown-script-names": {
    summary: "Markdown instructions must not reference npm run script names missing from package.json.",
    scope: "Tracked Markdown files. This is a command-name consistency check, not prose linting.",
    remediation: "Correct the documented command or add the missing package script deliberately.",
  },
};

const ARTIFACT_DIRECTORY_RE = /(^|\/)(\.artifacts|\.audit|coverage|dist|node_modules|playwright-report|test-results)(\/|$)/;
const CACHE_DIRECTORY_RE = /(^|\/)data\/cache(\/|$)/;
const NUMERIC_DUMP_RE = /^\d{6,}(?:\.[A-Za-z0-9]+)?$/;
const SECRET_FILE_RE = /^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519|secrets?\.(?:json|ya?ml|toml)|credentials\.(?:json|ya?ml|toml)|.+\.(?:pem|key|p12|pfx))$/i;
const PRIVATE_ENV_RE = /^\.env(?:\..+)?$/;
const ENV_EXAMPLES = new Set([".env.example", ".env.sample", ".env.template"]);
const COLOR_RE = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?)\(\s*[^()]*\)/g;
const RAW_BUTTON_RE = /<button(?=[\s>/])/g;
const MARKDOWN_SCRIPT_RE = /\bnpm\s+run\s+([A-Za-z0-9:_-]+)/g;
const EMOJI_RE = /[\p{Extended_Pictographic}\uFE0F]/gu;
const LEGAL_TEXT_SYMBOLS = new Set(["©", "®", "™"]);

function usage() {
  return `Usage: node scripts/check-agent-rules.mjs [options]

Checks executable agent/design rules against tracked repository files.

Options:
  --json                 Emit one-line machine-readable JSON
  --rule <id>            Run only one rule; repeat or comma-separate ids
  --list-rules           List rule ids and summaries
  --explain <id>         Show detailed scope and remediation for one rule
  --root <path>          Repository root (default: current directory)
  --files-file <path>    Newline-delimited repo-relative file list; use - for stdin
                         (default: git ls-files; intended for tests and pipelines)
  --help                 Show this help

Examples:
  node scripts/check-agent-rules.mjs
  node scripts/check-agent-rules.mjs --json
  node scripts/check-agent-rules.mjs --rule no-raw-colors --rule markdown-script-names
  node scripts/check-agent-rules.mjs --explain no-unauthorized-raw-buttons
  npm run check:agent-rules -- --json
  git ls-files > files.txt && node scripts/check-agent-rules.mjs --files-file files.txt
`;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function globToRegExp(glob) {
  let out = "";
  for (let index = 0; index < glob.length; index += 1) {
    if (glob.slice(index, index + 3) === "**/") {
      out += "(?:.*/)?";
      index += 2;
    } else if (glob.slice(index, index + 2) === "**") {
      out += ".*";
      index += 1;
    } else if (glob[index] === "*") {
      out += "[^/]*";
    } else {
      out += escapeRegExp(glob[index]);
    }
  }
  return new RegExp(`^${out}$`);
}

function normalizeRepoPath(value, label) {
  const normalized = value.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized) throw new Error(`${label} contains an empty path`);
  if (/^(?:[A-Za-z]:[\\/]|[\\/])/.test(value) || normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) {
    throw new Error(`${label} must be repo-relative: ${value}`);
  }
  return normalized;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (text.charCodeAt(cursor) === 10) line += 1;
  }
  return line;
}

function lineTextAt(text, index) {
  const start = text.lastIndexOf("\n", index - 1) + 1;
  const end = text.indexOf("\n", index);
  return text.slice(start, end === -1 ? text.length : end).trim();
}

function blankComments(source) {
  const chars = source.split("");
  let state = "code";
  let escaped = false;
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    const next = chars[index + 1];
    if (state === "line") {
      if (char === "\n") state = "code";
      else chars[index] = " ";
      continue;
    }
    if (state === "block") {
      if (char === "*" && next === "/") {
        chars[index] = " ";
        chars[index + 1] = " ";
        index += 1;
        state = "code";
      } else if (char !== "\n") {
        chars[index] = " ";
      }
      continue;
    }
    if (state === "single" || state === "double" || state === "template") {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if ((state === "single" && char === "'") || (state === "double" && char === '"') || (state === "template" && char === "`")) {
        state = "code";
      }
      continue;
    }
    if (char === "'") state = "single";
    else if (char === '"') state = "double";
    else if (char === "`") state = "template";
    else if (char === "/" && next === "/") {
      chars[index] = " ";
      chars[index + 1] = " ";
      index += 1;
      state = "line";
    } else if (char === "/" && next === "*") {
      chars[index] = " ";
      chars[index + 1] = " ";
      index += 1;
      state = "block";
    }
  }
  return chars.join("");
}

function violation(rule, file, line, match, reason, remediation) {
  return { rule, file, line, match, reason, remediation };
}

function isSourceUiFile(file) {
  return file === "index.html" || /^src\/.*\.(?:ts|tsx|css)$/.test(file);
}

function isComponentColorFile(file) {
  return /^src\/(?:ui|components)\/.*\.(?:ts|tsx)$/.test(file) || /^src\/(?:App|main)\.tsx$/.test(file);
}

function isComponentButtonFile(file) {
  return /^src\/(?:ui|components)\/.*\.tsx$/.test(file) || /^src\/(?:App|main)\.tsx$/.test(file);
}

function readRepoFile(context, file) {
  if (!context.fileText.has(file)) {
    const absolute = path.join(context.root, file);
    context.fileText.set(file, existsSync(absolute) ? readFileSync(absolute, "utf8") : null);
  }
  return context.fileText.get(file);
}

function allowlisted(entries, file, contextText) {
  return entries.some((entry) => {
    if (!entry.regex.test(file)) return false;
    return !entry.match || entry.match === "*" || contextText.includes(entry.match);
  });
}

function checkTrackedArtifacts(context) {
  const violations = [];
  for (const file of context.files) {
    const base = file.split("/").pop() ?? file;
    if (ARTIFACT_DIRECTORY_RE.test(file) || CACHE_DIRECTORY_RE.test(file) || /\.(?:log|patch|diff)$/i.test(base) || NUMERIC_DUMP_RE.test(base)) {
      violations.push(violation(
        "no-tracked-artifacts",
        file,
        null,
        file,
        "Tracked path matches a generated artifact, cache, log, patch, or numeric dump pattern.",
        "Untrack the file, keep it covered by .gitignore, and regenerate it locally rather than committing it.",
      ));
    } else if ((PRIVATE_ENV_RE.test(base) && !ENV_EXAMPLES.has(base)) || SECRET_FILE_RE.test(base)) {
      violations.push(violation(
        "no-tracked-artifacts",
        file,
        null,
        base,
        "Tracked filename looks like a secret or private credential artifact.",
        "Remove it from git, rotate any exposed credential, and keep only a documented example/template file tracked.",
      ));
    }
  }
  return violations;
}

function checkEmoji(context) {
  const violations = [];
  for (const file of context.files) {
    if (!isSourceUiFile(file)) continue;
    const text = readRepoFile(context, file);
    if (text === null) continue;
    for (const match of text.matchAll(EMOJI_RE)) {
      const symbol = match[0];
      if (LEGAL_TEXT_SYMBOLS.has(symbol)) continue;
      const index = match.index ?? 0;
      const codePoint = symbol.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0") ?? "unknown";
      violations.push(violation(
        "no-emoji-in-source",
        file,
        lineNumberAt(text, index),
        `${symbol} U+${codePoint}`,
        "Emoji and pictographic symbols are not allowed in UI/source files.",
        "Replace the symbol with a Lucide icon or a shared visual primitive; use plain text for textual meaning.",
      ));
    }
  }
  return violations;
}

function checkRawColors(context) {
  const violations = [];
  for (const file of context.files) {
    if (!isComponentColorFile(file)) continue;
    const original = readRepoFile(context, file);
    if (original === null) continue;
    const text = blankComments(original);
    for (const match of text.matchAll(COLOR_RE)) {
      const index = match.index ?? 0;
      const contextText = text.slice(Math.max(0, index - 180), Math.min(text.length, index + match[0].length + 180));
      if (allowlisted(context.config.allowlists.rawColors, file, contextText)) continue;
      violations.push(violation(
        "no-raw-colors",
        file,
        lineNumberAt(text, index),
        match[0],
        "Raw color literal appears in a screen/UI component outside a reasoned executable exception.",
        "Use a token-backed utility or centralized constant. If this is cartographic or shared visual-effect code, centralize it and document the exception in scripts/agent-rules.config.json.",
      ));
    }
  }
  return violations;
}

function checkRawButtons(context) {
  const violations = [];
  for (const file of context.files) {
    if (!isComponentButtonFile(file)) continue;
    const original = readRepoFile(context, file);
    if (original === null) continue;
    const text = blankComments(original);
    for (const match of text.matchAll(RAW_BUTTON_RE)) {
      const index = match.index ?? 0;
      const contextText = text.slice(index, Math.min(text.length, index + 700));
      if (allowlisted(context.config.allowlists.rawButtons, file, contextText)) continue;
      violations.push(violation(
        "no-unauthorized-raw-buttons",
        file,
        lineNumberAt(text, index),
        lineTextAt(text, index) || "<button>",
        "Raw lowercase <button> appears outside the primitive/control/canvas-like executable allowlist.",
        "Compose Button/ButtonLink or the nearest shared control. If this is a genuinely primitive, map, minimap, touch, or canvas-like interaction layer, add a narrow reasoned exception.",
      ));
    }
  }
  return violations;
}

function checkMarkdownScripts(context) {
  const violations = [];
  const packagePath = path.join(context.root, "package.json");
  if (!existsSync(packagePath)) {
    return [violation(
      "markdown-script-names",
      "package.json",
      null,
      "missing package.json",
      "package.json is required to validate markdown npm script references.",
      "Run the checker from a repository root containing package.json.",
    )];
  }
  const packageJson = JSON.parse(readFileSync(packagePath, "utf8"));
  const scripts = new Set(Object.keys(packageJson.scripts ?? {}));
  for (const file of context.files) {
    if (!file.endsWith(".md")) continue;
    const text = readRepoFile(context, file);
    if (text === null) continue;
    for (const match of text.matchAll(MARKDOWN_SCRIPT_RE)) {
      const scriptName = match[1];
      if (scripts.has(scriptName)) continue;
      const index = match.index ?? 0;
      violations.push(violation(
        "markdown-script-names",
        file,
        lineNumberAt(text, index),
        `npm run ${scriptName}`,
        `Markdown references npm script '${scriptName}', which is not defined in package.json.`,
        "Correct the documented command or add the missing package script deliberately.",
      ));
    }
  }
  return violations;
}

const RULE_CHECKS = {
  "no-tracked-artifacts": checkTrackedArtifacts,
  "no-emoji-in-source": checkEmoji,
  "no-raw-colors": checkRawColors,
  "no-unauthorized-raw-buttons": checkRawButtons,
  "markdown-script-names": checkMarkdownScripts,
};

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    json: false,
    rules: [],
    filesFile: null,
    listRules: false,
    explain: null,
    help: false,
  };
  const readValue = (args, index, flag) => {
    const missing = () => new Error(`Missing value for ${flag}. Example: node scripts/check-agent-rules.mjs ${flag} <value>`);
    const inline = args[index].slice(flag.length + 1);
    if (args[index].startsWith(`${flag}=`)) {
      if (!inline) throw missing();
      return { value: inline, next: index + 1 };
    }
    if (index + 1 >= args.length || !args[index + 1]) throw missing();
    return { value: args[index + 1], next: index + 2 };
  };
  for (let index = 0; index < argv.length;) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      index += 1;
    } else if (arg === "--json") {
      options.json = true;
      index += 1;
    } else if (arg === "--list-rules") {
      options.listRules = true;
      index += 1;
    } else if (arg === "--root" || arg.startsWith("--root=")) {
      const parsed = readValue(argv, index, "--root");
      options.root = parsed.value;
      index = parsed.next;
    } else if (arg === "--files-file" || arg.startsWith("--files-file=")) {
      const parsed = readValue(argv, index, "--files-file");
      options.filesFile = parsed.value;
      index = parsed.next;
    } else if (arg === "--rule" || arg.startsWith("--rule=")) {
      const parsed = readValue(argv, index, "--rule");
      options.rules.push(...parsed.value.split(",").map((rule) => rule.trim()).filter(Boolean));
      index = parsed.next;
    } else if (arg === "--explain" || arg.startsWith("--explain=")) {
      const parsed = readValue(argv, index, "--explain");
      options.explain = parsed.value;
      index = parsed.next;
    } else {
      throw new Error(`Unknown argument '${arg}'. Run: node scripts/check-agent-rules.mjs --help`);
    }
  }
  return options;
}

function validateRuleIds(ids) {
  for (const id of ids) {
    if (!RULE_ORDER.includes(id)) {
      throw new Error(`Unknown rule '${id}'. Available rules: ${RULE_ORDER.join(", ")}`);
    }
  }
}

function validateAllowlist(entries, name) {
  if (!Array.isArray(entries)) throw new Error(`scripts/agent-rules.config.json: allowlists.${name} must be an array`);
  return entries.map((entry, index) => {
    if (!entry || typeof entry.file !== "string" || !entry.file.trim()) {
      throw new Error(`scripts/agent-rules.config.json: allowlists.${name}[${index}].file is required`);
    }
    if (entry.match !== undefined && typeof entry.match !== "string") {
      throw new Error(`scripts/agent-rules.config.json: allowlists.${name}[${index}].match must be a string`);
    }
    if (!entry.reason || typeof entry.reason !== "string" || entry.reason.trim().length < 12) {
      throw new Error(`scripts/agent-rules.config.json: allowlists.${name}[${index}].reason must explain the exception`);
    }
    return {
      file: normalizeRepoPath(entry.file, `allowlists.${name}[${index}].file`),
      match: entry.match,
      reason: entry.reason,
      regex: globToRegExp(normalizeRepoPath(entry.file, `allowlists.${name}[${index}].file`)),
    };
  });
}

function loadConfig() {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(configPath, "utf8"));
  } catch (error) {
    throw new Error(`Unable to load scripts/agent-rules.config.json: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  return {
    allowlists: {
      rawColors: validateAllowlist(parsed.allowlists?.rawColors, "rawColors"),
      rawButtons: validateAllowlist(parsed.allowlists?.rawButtons, "rawButtons"),
    },
  };
}

function loadFiles(options) {
  let raw;
  if (options.filesFile !== null) {
    raw = options.filesFile === "-"
      ? readFileSync(0, "utf8")
      : readFileSync(path.resolve(options.root, options.filesFile), "utf8");
  } else {
    try {
      raw = execFileSync("git", ["-C", options.root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    } catch (error) {
      throw new Error(`Unable to list tracked files with git. Run inside a git worktree or pass --files-file. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  const separator = options.filesFile === null ? "\0" : /\r?\n/;
  return [...new Set(raw.split(separator).map((file) => file.trim()).filter(Boolean).map((file) => normalizeRepoPath(file, "file list")))].sort();
}

function explainRule(id, config) {
  const help = RULE_HELP[id];
  if (!help) throw new Error(`Unknown rule '${id}'. Available rules: ${RULE_ORDER.join(", ")}`);
  const entries = id === "no-raw-colors" ? config.allowlists.rawColors : id === "no-unauthorized-raw-buttons" ? config.allowlists.rawButtons : [];
  const allowlistText = entries.length
    ? entries.map((entry) => `  - ${entry.file}${entry.match && entry.match !== "*" ? ` when context contains ${JSON.stringify(entry.match)}` : ""}: ${entry.reason}`).join("\n")
    : "  none";
  return `${id}\n\n${help.summary}\n\nScope:\n  ${help.scope}\n\nRemediation:\n  ${help.remediation}\n\nExecutable allowlists:\n${allowlistText}\n\nExamples:\n  node scripts/check-agent-rules.mjs --rule ${id}\n  node scripts/check-agent-rules.mjs --rule ${id} --json\n`;
}

function humanOutput(payload) {
  if (payload.ok) {
    return `agent-rules: pass (${payload.filesChecked} files, ${payload.rules.length} rules)`;
  }
  const lines = [`agent-rules: ${payload.violationCount} violation${payload.violationCount === 1 ? "" : "s"} (${payload.filesChecked} files)`];
  let currentRule = null;
  for (const item of payload.violations) {
    if (item.rule !== currentRule) {
      currentRule = item.rule;
      lines.push(`\n${currentRule}:`);
    }
    lines.push(`  ${item.file}${item.line === null ? "" : `:${item.line}`}  ${item.match}`);
    lines.push(`    reason: ${item.reason}`);
    lines.push(`    fix: ${item.remediation}`);
  }
  lines.push("\nNext: run node scripts/check-agent-rules.mjs --explain <rule-id> for scope and examples.");
  return lines.join("\n");
}

function run(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(usage());
    return 0;
  }
  validateRuleIds(options.rules);
  const config = loadConfig();
  if (options.listRules) {
    for (const id of RULE_ORDER) process.stdout.write(`${id}  ${RULE_HELP[id].summary}\n`);
    return 0;
  }
  if (options.explain) {
    validateRuleIds([options.explain]);
    process.stdout.write(explainRule(options.explain, config));
    return 0;
  }
  const root = path.resolve(options.root);
  const files = loadFiles({ ...options, root });
  const selectedRules = options.rules.length ? [...new Set(options.rules)] : RULE_ORDER;
  const context = { root, files, config, fileText: new Map() };
  const violations = selectedRules
    .flatMap((rule) => RULE_CHECKS[rule](context))
    .sort((a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
  const payload = {
    ok: violations.length === 0,
    filesChecked: files.length,
    rules: selectedRules,
    violationCount: violations.length,
    violations,
  };
  if (options.json) process.stdout.write(`${JSON.stringify(payload)}\n`);
  else if (payload.ok) process.stdout.write(`${humanOutput(payload)}\n`);
  else process.stderr.write(`${humanOutput(payload)}\n`);
  return payload.ok ? 0 : 1;
}

try {
  process.exitCode = run(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`agent-rules: error: ${message}\n`);
  process.stderr.write("agent-rules: run node scripts/check-agent-rules.mjs --help for usage\n");
  process.exitCode = 2;
}
