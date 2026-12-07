import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const scriptPath = fileURLToPath(import.meta.url);
const configPath = path.join(path.dirname(scriptPath), "agent-rules.config.json");

const RULE_ORDER = [
  "no-tracked-artifacts",
  "no-emoji-in-source",
  "no-raw-colors",
  "no-unauthorized-raw-buttons",
  "no-arbitrary-typography",
  "no-pure-white-ui",
  "no-one-off-gradients",
  "no-duplicate-dialog-frames",
  "no-local-motion-constants",
  "no-inappropriate-rounded-full",
  "no-decorative-looping-motion",
  "no-prohibited-mechanics",
  "canonical-proof-evidence",
  "agent-swarm-contract",
  "markdown-script-names",
];

const RULE_HELP = {
  "no-tracked-artifacts": {
    summary: "Git-visible repository files must not be generated output, worker scratch, secrets, caches, logs, or numeric dump files.",
    scope: "Every tracked or untracked non-ignored path reported by git ls-files --cached --others --exclude-standard, or every path supplied through --files-file.",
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
  "no-arbitrary-typography": {
    summary: "UI TSX must not use arbitrary-value typography utilities such as text-[...], tracking-[...], or leading-[...].",
    scope: "TSX files under src/ui and src/components plus src/App.tsx and src/main.tsx. Variant-prefixed utilities are treated as the same utility.",
    remediation: "Use the type scale and tokenized typography utilities. If a truly one-off editorial value is unavoidable, add an exact file/line/count-bounded exception with an owner and reason.",
  },
  "no-pure-white-ui": {
    summary: "UI/screen components must not use pure-white text-white, bg-white, or border-white utilities.",
    scope: "TSX files under src/ui and src/components plus src/App.tsx and src/main.tsx, including opacity-modified and variant-prefixed forms of those utilities.",
    remediation: "Use token-backed foreground, surface, border, or primary-foreground utilities instead of hard white.",
  },
  "no-one-off-gradients": {
    summary: "UI styling must not introduce one-off CSS or Tailwind gradients outside central CSS or approved shared styling primitives.",
    scope: "TS/TSX/CSS files under src/ui, src/components, and src/lib plus src/App.tsx and src/main.tsx. src/styles.css is the central-CSS owner and is outside this scan. Existing metallic effects are exact count-bounded exceptions.",
    remediation: "Move reusable treatment into central CSS or a shared styling primitive. Document any special material effect as an exact exception instead of copying gradient syntax into screens.",
  },
  "no-duplicate-dialog-frames": {
    summary: "Dialog frames and focus traps must use centralized panel/focus primitives rather than duplicate raw implementations.",
    scope: "TS/TSX files under src/ui, src/components, and src/lib plus src/App.tsx and src/main.tsx. src/ui/PanelChrome.tsx and src/components/motion/command-palette.tsx own dialog frames; src/lib/hooks/use-focus-trap.ts and src/lib/focusable.ts own trap mechanics.",
    remediation: "Render modal content through PanelChrome or the owning primitive, and call useFocusTrap instead of adding focusin listeners, manual Tab cycling, or a new role=dialog frame.",
  },
  "no-local-motion-constants": {
    summary: "UI motion must use shared motion tokens rather than new local spring objects or cubic-bezier arrays.",
    scope: "TS/TSX files under src/ui, src/components, and src/lib plus src/App.tsx and src/main.tsx. src/lib/ease.ts is the shared motion owner. Existing local uses are exact file/line/owner/reason exceptions with regression-count bounds.",
    remediation: "Use a token from src/lib/ease.ts or add a genuinely shared token there. Only legacy local physics may be exceptioned, with exact count bounds.",
  },
  "no-inappropriate-rounded-full": {
    summary: "rounded-full is reserved for deliberately radial, progress, badge, or explicitly documented legacy cases.",
    scope: "TSX files under src/ui and src/components plus src/App.tsx and src/main.tsx. Every existing use is categorized and count-bounded in scripts/agent-rules.config.json.",
    remediation: "Use rounded-control, rounded-panel, rounded-hud, or another shape token for non-radial rectangles and pills. Add no new rounded-full use unless it is deliberately radial/progress/badge and documented.",
  },
  "no-decorative-looping-motion": {
    summary: "Decorative infinite motion is prohibited outside loading, progress, boot, or explicitly documented exceptions.",
    scope: "TS/TSX/CSS files under src/ui, src/components, and src/lib plus src/App.tsx, src/main.tsx, and src/styles.css. Detects repeat: Infinity, infinite CSS animation declarations, and looping Tailwind animate utilities.",
    remediation: "Remove the loop or tie it to a real loading/progress/boot state. Special material loops require an exact owner/reason/count-bounded exception.",
  },
  "no-prohibited-mechanics": {
    summary: "Runtime product code must not reintroduce retired invented traversal, progression, combat, NPC, timed-challenge, or chat-input mechanics.",
    scope: "Semantic TypeScript/TSX API, import, file-existence, type-union, interface, persistence, and realtime-protocol checks over the protected runtime surfaces configured in scripts/agent-rules.config.json. Tests, docs, scripts, static fixtures, world art/audio internals, and generated data are outside this runtime surface.",
    remediation: "Remove the retired mechanic API/state/event/persistence/protocol surface entirely. Preserve only landmark discovery, Beta Bridge repainting, real traditions/events, emotes, chat-as-chat, ambient NPCs, and walking/sprint/jump traversal. This rule has no count-bounded legacy inventory: the prohibited count must stay zero.",
  },
  "canonical-proof-evidence": {
    summary: "Canonical validation/proof commands, their owning script files, and generated-evidence ignore boundaries must remain intact.",
    scope: "package.json, .gitignore, .vercelignore, and the canonical proof/reproducibility script paths configured in scripts/agent-rules.config.json.",
    remediation: "Restore the exact canonical command or ignore entry, or change both package.json and scripts/agent-rules.config.json deliberately in the same commit. Never track generated evidence.",
  },
  "agent-swarm-contract": {
    summary: "The swarm prompt/blackboard template must preserve the machine-checkable lane ownership, acceptance, validation, commit, and report contract.",
    scope: "docs/agent-swarm.md plus configured discoverability references in AGENTS.md and README.md.",
    remediation: "Restore the required section, blackboard key, or reference. Change the template and checker together when the orchestration contract itself deliberately changes.",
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
const ARBITRARY_TYPOGRAPHY_RE = /(^|[\s"'`{:])(!?(?:text|tracking|leading)-\[[^\]\s]+\]!?)/g;
const PURE_WHITE_UTILITY_RE = /(^|[\s"'`{:])(!?(?:text|bg|border)-white(?:\/(?:\d{1,3}|\[[^\]\s]+\]))?!?)(?=$|[\s"'`}\\])/g;
const ROUNDED_FULL_RE = /(^|[\s"'`{:])(!?rounded-full!?)(?=$|[\s"'`}\\])/g;
const CSS_GRADIENT_RE = /\b(?:linear|radial|conic)-gradient\s*\(/g;
const SVG_GRADIENT_ELEMENT_RE = /<(?:linear|radial)Gradient\b/g;
const TAILWIND_GRADIENT_RE = /(^|[\s"'`{:])(!?bg-gradient-to-(?:t|tr|r|br|b|bl|l|tl)!?)(?=$|[\s"'`}\\])/g;
const RAW_DIALOG_ROLE_RE = /\brole\s*=\s*(?:\{\s*)?["'](?:dialog|alertdialog)["']\s*\}?/g;
const RAW_FOCUSIN_LISTENER_RE = /\bdocument\.addEventListener\(\s*["']focusin["']/g;
const RAW_CYCLE_TAB_RE = /\bcycleTab\s*\(/g;
const MOTION_CONFIG_OBJECT_RE = /\{[^{}]*(?:\btype\s*:\s*["']spring["']|\bstiffness\s*:|\bdamping\s*:|\bmass\s*:)[^{}]*\}/g;
const MOTION_CONTEXT_RE = /(?:\bmotion\/react\b|\buseSpring\s*\(|<motion\.)/;
const MOTION_TRIGGER_RE = /\btype\s*:\s*["']spring["']|\bstiffness\s*:|\bdamping\s*:|\bmass\s*:/;
const LOCAL_CUBIC_BEZIER_ARRAY_RE = /\bease\s*:\s*\[\s*(?:-?\d|\.)/g;
const REPEAT_INFINITY_RE = /\brepeat\s*:\s*Infinity\b/g;
const INFINITE_CSS_ANIMATION_RE = /\banimation\s*:[^;}\n]*\binfinite\b|\banimation-iteration-count\s*:\s*infinite\b/gi;
const LOOPING_ANIMATE_UTILITY_RE = /(^|[\s"'`{:])(!?animate-(?:spin|ping|pulse|bounce)!?)(?=$|[\s"'`}\\])/g;
const DIALOG_FRAME_OWNER_FILES = new Set([
  "src/ui/PanelChrome.tsx",
  "src/components/motion/command-palette.tsx",
]);
const FOCUS_TRAP_OWNER_FILES = new Set([
  "src/lib/hooks/use-focus-trap.ts",
  "src/lib/focusable.ts",
]);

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
                         (default: git ls-files --cached --others --exclude-standard;
                         intended for tests and pipelines)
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

function isScreenComponentTsxFile(file) {
  return /^src\/(?:ui|components)\/.*\.tsx$/.test(file) || /^src\/(?:App|main)\.tsx$/.test(file);
}

function isInterfaceTsFile(file) {
  return /^src\/(?:ui|components|lib)\/.*\.(?:ts|tsx)$/.test(file) || /^src\/(?:App|main)\.tsx$/.test(file);
}

function isInterfaceStyleFile(file) {
  return /^src\/(?:ui|components|lib)\/.*\.(?:ts|tsx|css)$/.test(file) || /^src\/(?:App|main)\.tsx$/.test(file);
}

function isInterfaceMotionFile(file) {
  return isInterfaceTsFile(file) && file !== "src/lib/ease.ts";
}

function isLoopingMotionFile(file) {
  return isInterfaceTsFile(file) || /^src\/(?:ui|components|lib)\/.*\.css$/.test(file) || file === "src/styles.css";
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

function contextAround(text, index, matchLength, radius = 320) {
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + matchLength + radius);
  return text.slice(start, end).replace(/\s+/g, " ");
}

function rawFinding(rule, file, line, match, reason, remediation, contextText) {
  return { ...violation(rule, file, line, match, reason, remediation), context: contextText };
}

function publicFinding(item) {
  return {
    rule: item.rule,
    file: item.file,
    line: item.line,
    match: item.match,
    reason: item.reason,
    remediation: item.remediation,
  };
}

function exceptionMatches(entry, finding) {
  if (entry.file !== finding.file) return false;
  const haystack = `${finding.match} ${finding.context}`;
  return haystack.includes(entry.match);
}

function applyExceptionLedger(rule, findings, entries) {
  const usedByIndex = entries.map(() => 0);
  const violations = [];
  for (const finding of findings) {
    const candidates = entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry, index }) => usedByIndex[index] < entry.count && exceptionMatches(entry, finding))
      .sort((a, b) => b.entry.match.length - a.entry.match.length || a.index - b.index);
    if (candidates.length === 0) {
      violations.push(publicFinding(finding));
    } else {
      usedByIndex[candidates[0].index] += 1;
    }
  }
  const exceptionUses = usedByIndex.reduce((sum, used) => sum + used, 0);
  const exceptionSlots = entries.reduce((sum, entry) => sum + entry.count, 0);
  return {
    violations,
    inventory: {
      mode: entries.length === 0 ? "enforcing-zero-exceptions" : "enforcing-with-count-bounded-exceptions",
      findings: findings.length,
      excepted: exceptionUses,
      violations: violations.length,
      exceptionsConfigured: entries.length,
      exceptionSlots,
      exceptionUses,
      unusedExceptionSlots: exceptionSlots - exceptionUses,
      exceptions: entries.map((entry, index) => ({
        file: entry.file,
        line: entry.line,
        match: entry.match,
        count: entry.count,
        used: usedByIndex[index],
        owner: entry.owner,
        category: entry.category,
      })),
    },
  };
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
    if (!isScreenComponentTsxFile(file)) continue;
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

function collectPattern(findings, text, file, rule, regex, reason, remediation, tokenGroup = 0) {
  for (const match of text.matchAll(regex)) {
    const token = match[tokenGroup] ?? match[0];
    const leadingLength = tokenGroup > 0 ? match[1]?.length ?? 0 : 0;
    const index = (match.index ?? 0) + leadingLength;
    findings.push(rawFinding(
      rule,
      file,
      lineNumberAt(text, index),
      token,
      reason,
      remediation,
      contextAround(text, index, token.length),
    ));
  }
}

function collectMotionConfigObjects(findings, text, file, rule) {
  const motionContext = MOTION_CONTEXT_RE.test(text);
  for (const match of text.matchAll(MOTION_CONFIG_OBJECT_RE)) {
    const objectText = match[0];
    const trigger = objectText.match(MOTION_TRIGGER_RE)?.[0];
    if (!trigger) continue;
    const hasSpringType = /\btype\s*:\s*["']spring["']/.test(objectText);
    const hasCoreSpringProperty = /\b(?:stiffness|mass)\s*:/.test(objectText);
    const hasDamping = /\bdamping\s*:/.test(objectText);
    if (!hasSpringType && !hasCoreSpringProperty && !(motionContext && hasDamping)) continue;
    const triggerOffset = objectText.indexOf(trigger);
    const index = (match.index ?? 0) + triggerOffset;
    findings.push(rawFinding(
      rule,
      file,
      lineNumberAt(text, index),
      trigger,
      "Local spring configuration appears outside shared motion ownership.",
      "Use or add a shared spring token in src/lib/ease.ts. Legacy local physics require an exact file/line/owner/reason count-bounded exception.",
      contextAround(text, index, trigger.length),
    ));
  }
}

function checkArbitraryTypography(context) {
  const rule = "no-arbitrary-typography";
  const findings = [];
  for (const file of context.files) {
    if (!isScreenComponentTsxFile(file)) continue;
    const original = readRepoFile(context, file);
    if (original === null) continue;
    collectPattern(
      findings,
      blankComments(original),
      file,
      rule,
      ARBITRARY_TYPOGRAPHY_RE,
      "Arbitrary-value typography utility appears in UI TSX instead of the type scale.",
      "Use tokenized typography utilities. If this is a deliberate editorial exception, document the exact occurrence in scripts/agent-rules.config.json.",
      2,
    );
  }
  return applyExceptionLedger(rule, findings, context.config.exceptions.arbitraryTypography);
}

function checkPureWhiteUi(context) {
  const rule = "no-pure-white-ui";
  const findings = [];
  for (const file of context.files) {
    if (!isScreenComponentTsxFile(file)) continue;
    const original = readRepoFile(context, file);
    if (original === null) continue;
    collectPattern(
      findings,
      blankComments(original),
      file,
      rule,
      PURE_WHITE_UTILITY_RE,
      "Pure-white UI utility appears in a screen/UI component instead of a semantic token.",
      "Use token-backed foreground, surface, border, or primary-foreground utilities rather than hard white.",
      2,
    );
  }
  return applyExceptionLedger(rule, findings, context.config.exceptions.pureWhiteUi);
}

function checkOneOffGradients(context) {
  const rule = "no-one-off-gradients";
  const findings = [];
  for (const file of context.files) {
    if (!isInterfaceStyleFile(file) || file === "src/styles.css") continue;
    const original = readRepoFile(context, file);
    if (original === null) continue;
    const text = blankComments(original);
    collectPattern(
      findings,
      text,
      file,
      rule,
      CSS_GRADIENT_RE,
      "Raw CSS gradient appears outside central CSS or an approved styling primitive exception.",
      "Move reusable treatment into central CSS/shared styling ownership, or document a special material effect as an exact count-bounded exception.",
    );
    collectPattern(
      findings,
      text,
      file,
      rule,
      SVG_GRADIENT_ELEMENT_RE,
      "SVG gradient element appears outside central visual ownership or an approved special-case exception.",
      "Move reusable treatment into central CSS/shared visual ownership, or document a special cartographic/material effect as an exact count-bounded exception.",
    );
    collectPattern(
      findings,
      text,
      file,
      rule,
      TAILWIND_GRADIENT_RE,
      "Tailwind gradient utility appears outside central CSS or an approved styling primitive exception.",
      "Move reusable treatment into central CSS/shared styling ownership, or document a special material effect as an exact count-bounded exception.",
      2,
    );
  }
  return applyExceptionLedger(rule, findings, context.config.exceptions.oneOffGradients);
}

function checkDuplicateDialogFrames(context) {
  const rule = "no-duplicate-dialog-frames";
  const findings = [];
  for (const file of context.files) {
    if (!isInterfaceTsFile(file)) continue;
    const original = readRepoFile(context, file);
    if (original === null) continue;
    const text = blankComments(original);
    if (!DIALOG_FRAME_OWNER_FILES.has(file)) {
      collectPattern(
        findings,
        text,
        file,
        rule,
        RAW_DIALOG_ROLE_RE,
        "Raw role=dialog frame appears outside centralized panel/primitive ownership.",
        "Render through PanelChrome or the owning dialog primitive instead of creating another dialog frame.",
      );
    }
    if (!FOCUS_TRAP_OWNER_FILES.has(file)) {
      collectPattern(
        findings,
        text,
        file,
        rule,
        RAW_FOCUSIN_LISTENER_RE,
        "Raw focusin listener appears outside the centralized focus-trap implementation.",
        "Use useFocusTrap; do not duplicate focus containment listeners in feature code.",
      );
      collectPattern(
        findings,
        text,
        file,
        rule,
        RAW_CYCLE_TAB_RE,
        "Direct Tab-cycling logic appears outside the centralized focus-trap implementation.",
        "Use useFocusTrap; do not duplicate manual focus cycling in feature code.",
      );
    }
  }
  return applyExceptionLedger(rule, findings, context.config.exceptions.dialogFrames);
}

function checkLocalMotionConstants(context) {
  const rule = "no-local-motion-constants";
  const findings = [];
  for (const file of context.files) {
    if (!isInterfaceMotionFile(file)) continue;
    const original = readRepoFile(context, file);
    if (original === null) continue;
    const text = blankComments(original);
    collectMotionConfigObjects(findings, text, file, rule);
    collectPattern(
      findings,
      text,
      file,
      rule,
      LOCAL_CUBIC_BEZIER_ARRAY_RE,
      "Local cubic-bezier motion array appears outside shared motion ownership.",
      "Use or add a shared easing token in src/lib/ease.ts. Legacy one-off curves require an exact file/line/owner/reason count-bounded exception.",
    );
  }
  return applyExceptionLedger(rule, findings, context.config.exceptions.localMotionConstants);
}

function checkInappropriateRoundedFull(context) {
  const rule = "no-inappropriate-rounded-full";
  const findings = [];
  for (const file of context.files) {
    if (!isScreenComponentTsxFile(file)) continue;
    const original = readRepoFile(context, file);
    if (original === null) continue;
    collectPattern(
      findings,
      blankComments(original),
      file,
      rule,
      ROUNDED_FULL_RE,
      "rounded-full appears without a categorized radial/progress/badge or explicit legacy exception.",
      "Use a shape token for non-radial rectangles and pills. New rounded-full use must be deliberately radial/progress/badge and documented with an exact count-bounded exception.",
      2,
    );
  }
  return applyExceptionLedger(rule, findings, context.config.exceptions.roundedFull);
}

function checkDecorativeLoopingMotion(context) {
  const rule = "no-decorative-looping-motion";
  const findings = [];
  for (const file of context.files) {
    if (!isLoopingMotionFile(file)) continue;
    const original = readRepoFile(context, file);
    if (original === null) continue;
    const text = blankComments(original);
    collectPattern(
      findings,
      text,
      file,
      rule,
      REPEAT_INFINITY_RE,
      "Infinite motion repeat appears outside loading/progress/boot or a documented exception.",
      "Remove the decorative loop or tie it to a real loading/progress/boot state; special cases need exact count-bounded exceptions.",
    );
    collectPattern(
      findings,
      text,
      file,
      rule,
      INFINITE_CSS_ANIMATION_RE,
      "Infinite CSS animation appears outside loading/progress/boot or a documented exception.",
      "Remove the decorative loop or tie it to a real loading/progress/boot state; special cases need exact count-bounded exceptions.",
    );
    collectPattern(
      findings,
      text,
      file,
      rule,
      LOOPING_ANIMATE_UTILITY_RE,
      "Looping Tailwind animation utility appears outside loading/progress/boot or a documented exception.",
      "Remove the decorative loop or tie it to a real loading/progress/boot state; special cases need exact count-bounded exceptions.",
      2,
    );
  }
  return applyExceptionLedger(rule, findings, context.config.exceptions.decorativeLoopingMotion);
}

function isTsLikeFile(file) {
  return /\.(?:ts|tsx)$/.test(file);
}

function readTsSource(context, file) {
  if (!context.tsSources.has(file)) {
    const text = readRepoFile(context, file);
    context.tsSources.set(
      file,
      text === null
        ? null
        : ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS),
    );
  }
  return context.tsSources.get(file);
}

function visitAstNodes(root, callback) {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    callback(node);
    ts.forEachChild(node, (child) => {
      stack.push(child);
    });
  }
}

function propertyNameText(name, source) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return name.getText(source);
}

function isPropertyNameNode(node) {
  const parent = node.parent;
  if (!parent) return false;
  return (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === node
  );
}

function moduleSpecifierText(node) {
  if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
    return { text: node.moduleSpecifier.text, node: node.moduleSpecifier };
  }
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    const first = node.arguments[0];
    if (first && ts.isStringLiteral(first)) return { text: first.text, node: first };
  }
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require") {
    const first = node.arguments[0];
    if (first && ts.isStringLiteral(first)) return { text: first.text, node: first };
  }
  return null;
}

function signatureTokenForNode(node, signature) {
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
    const text = node.text;
    const lower = text.toLowerCase();
    if (signature.identifierSet.has(text) || signature.identifierSubstrings.some((part) => lower.includes(part))) return text;
    return null;
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const text = node.text;
    if (isPropertyNameNode(node)) {
      const lower = text.toLowerCase();
      if (signature.identifierSet.has(text) || signature.identifierSubstrings.some((part) => lower.includes(part))) return text;
    }
    if (signature.literalSet.has(text) || signature.literalPrefixes.some((prefix) => text.startsWith(prefix))) return JSON.stringify(text);
  }
  if (ts.isTemplateExpression(node) && signature.literalPrefixes.some((prefix) => node.head.text.startsWith(prefix))) {
    return JSON.stringify(`${node.head.text}…`);
  }
  return null;
}

function astFinding(rule, file, source, text, node, token, reason, remediation) {
  const start = node.getStart(source);
  return rawFinding(
    rule,
    file,
    lineNumberAt(text, start),
    token,
    reason,
    remediation,
    contextAround(text, start, Math.max(1, token.length)),
  );
}

function unwrapExpression(expression) {
  let current = expression;
  while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

function findInterfaceDeclaration(source, name) {
  let found = null;
  visitAstNodes(source, (node) => {
    if (!found && ts.isInterfaceDeclaration(node) && node.name.text === name) found = node;
  });
  return found;
}

function findTypeAliasDeclaration(source, name) {
  let found = null;
  visitAstNodes(source, (node) => {
    if (!found && ts.isTypeAliasDeclaration(node) && node.name.text === name) found = node;
  });
  return found;
}

function findVariableDeclaration(source, name) {
  let found = null;
  visitAstNodes(source, (node) => {
    if (!found && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) found = node;
  });
  return found;
}

function stringLiteralFromType(typeNode) {
  if (ts.isLiteralTypeNode(typeNode) && ts.isStringLiteral(typeNode.literal)) return typeNode.literal.text;
  return null;
}

function collectStringLiteralTypeValues(typeNode) {
  if (ts.isUnionTypeNode(typeNode)) return typeNode.types.flatMap((part) => collectStringLiteralTypeValues(part));
  if (ts.isParenthesizedTypeNode(typeNode)) return collectStringLiteralTypeValues(typeNode.type);
  const literal = stringLiteralFromType(typeNode);
  return literal === null ? [`<${ts.SyntaxKind[typeNode.kind] ?? "non-literal"}>`] : [literal];
}

function collectUnionObjectTypeValues(typeNode, source) {
  if (ts.isUnionTypeNode(typeNode)) return typeNode.types.flatMap((part) => collectUnionObjectTypeValues(part, source));
  if (ts.isParenthesizedTypeNode(typeNode)) return collectUnionObjectTypeValues(typeNode.type, source);
  if (!ts.isTypeLiteralNode(typeNode)) return [`<${ts.SyntaxKind[typeNode.kind] ?? "non-object"}>`];
  const typeProperty = typeNode.members.find((member) => propertyNameText(member.name, source) === "type");
  if (!typeProperty || !typeProperty.type) return ["<missing type property>"];
  return collectStringLiteralTypeValues(typeProperty.type);
}

function uniqueStrings(values) {
  return [...new Set(values)];
}

function evaluateApiContract(source, contract) {
  if (contract.kind === "type-string-literals") {
    const declaration = findTypeAliasDeclaration(source, contract.name);
    return declaration
      ? { node: declaration, actual: uniqueStrings(collectStringLiteralTypeValues(declaration.type)) }
      : { node: null, actual: null };
  }
  if (contract.kind === "union-object-type-literals") {
    const declaration = findTypeAliasDeclaration(source, contract.name);
    return declaration
      ? { node: declaration, actual: uniqueStrings(collectUnionObjectTypeValues(declaration.type, source)) }
      : { node: null, actual: null };
  }
  if (contract.kind === "interface-members") {
    const declaration = findInterfaceDeclaration(source, contract.name);
    if (!declaration) return { node: null, actual: null };
    return {
      node: declaration,
      actual: uniqueStrings(declaration.members.map((member) => propertyNameText(member.name, source)).filter((name) => name !== null)),
    };
  }
  if (contract.kind === "interface-property-string-literals") {
    const declaration = findInterfaceDeclaration(source, contract.name);
    if (!declaration) return { node: null, actual: null };
    const property = declaration.members.find((member) => propertyNameText(member.name, source) === contract.property);
    if (!property || !property.type) return { node: declaration, actual: null };
    return { node: property, actual: uniqueStrings(collectStringLiteralTypeValues(property.type)) };
  }
  if (contract.kind === "const-string-array") {
    const declaration = findVariableDeclaration(source, contract.name);
    if (!declaration || !declaration.initializer) return { node: null, actual: null };
    const initializer = unwrapExpression(declaration.initializer);
    if (!ts.isArrayLiteralExpression(initializer)) return { node: declaration, actual: ["<non-array initializer>"] };
    return {
      node: declaration,
      actual: uniqueStrings(initializer.elements.map((element) => (ts.isStringLiteral(element) ? element.text : `<${ts.SyntaxKind[element.kind] ?? "non-literal"}>`))),
    };
  }
  throw new Error(`Unknown prohibited-mechanics API contract kind '${contract.kind}'`);
}

function apiContractViolation(context, contract) {
  const rule = "no-prohibited-mechanics";
  if (!context.files.includes(contract.file)) return null;
  const source = readTsSource(context, contract.file);
  const text = readRepoFile(context, contract.file);
  if (!source || text === null) return null;
  const evaluated = evaluateApiContract(source, contract);
  if (evaluated.actual === null) {
    const node = evaluated.node ?? source;
    return astFinding(
      rule,
      contract.file,
      source,
      text,
      node,
      contract.name,
      `[api-contract:${contract.id}] Required protected API declaration '${contract.name}' is missing or incomplete. ${contract.reason}`,
      contract.remediation,
    );
  }
  const expected = uniqueStrings(contract.expected);
  const missing = expected.filter((value) => !evaluated.actual.includes(value));
  const unexpected = evaluated.actual.filter((value) => !expected.includes(value));
  if (missing.length === 0 && unexpected.length === 0) return null;
  const drift = [
    unexpected.length ? `unexpected [${unexpected.join(", ")}]` : null,
    missing.length ? `missing [${missing.join(", ")}]` : null,
  ].filter(Boolean).join("; ");
  return astFinding(
    rule,
    contract.file,
    source,
    text,
    evaluated.node,
    `${contract.name}: ${drift}`,
    `[api-contract:${contract.id}] Protected API surface drifted from the exact legitimate contract: ${drift}. ${contract.reason}`,
    contract.remediation,
  );
}

function checkProhibitedMechanics(context) {
  const rule = "no-prohibited-mechanics";
  const spec = context.config.prohibitedMechanics;
  const findings = [];
  const trackedFiles = new Set(context.files);

  for (const entry of spec.forbiddenFiles) {
    if (!trackedFiles.has(entry.path)) continue;
    findings.push(rawFinding(
      rule,
      entry.path,
      null,
      entry.path,
      `[file:${entry.mechanic}] ${entry.reason}`,
      entry.remediation,
      entry.path,
    ));
  }

  const runtimeFiles = context.files.filter((file) => isTsLikeFile(file) && spec.runtimeSurfaceRegexes.some((regex) => regex.test(file)));
  for (const file of runtimeFiles) {
    const text = readRepoFile(context, file);
    const source = readTsSource(context, file);
    if (text === null || !source) continue;
    const applicableSignatures = spec.signatures.filter((signature) => signature.surfaceRegexes.some((regex) => regex.test(file)));
    const seenSignatureHits = new Set();
    visitAstNodes(source, (node) => {
      const specifier = moduleSpecifierText(node);
      if (specifier) {
        const normalizedSpecifier = specifier.text.replace(/\\/g, "/").toLowerCase();
        for (const entry of spec.forbiddenImports) {
          if (!normalizedSpecifier.includes(entry.fragment)) continue;
          findings.push(astFinding(
            rule,
            file,
            source,
            text,
            specifier.node,
            specifier.text,
            `[import:${entry.mechanic}] ${entry.reason}`,
            entry.remediation,
          ));
        }
      }

      for (const signature of applicableSignatures) {
        const token = signatureTokenForNode(node, signature);
        if (token === null) continue;
        const key = `${signature.id}:${node.pos}`;
        if (seenSignatureHits.has(key)) continue;
        seenSignatureHits.add(key);
        findings.push(astFinding(
          rule,
          file,
          source,
          text,
          node,
          token,
          `[signature:${signature.id}] ${signature.reason}`,
          signature.remediation,
        ));
      }
    });
  }

  for (const contract of spec.apiContracts) {
    const finding = apiContractViolation(context, contract);
    if (finding) findings.push(finding);
  }

  return applyExceptionLedger(rule, findings, []);
}

function checkCanonicalProofEvidence(context) {
  const rule = "canonical-proof-evidence";
  const spec = context.config.canonicalEvidence;
  const violations = [];
  const files = new Set(context.files);

  if (!files.has("package.json")) {
    violations.push(violation(
      rule,
      "package.json",
      null,
      "package.json",
      "The canonical npm command contract cannot be verified because package.json is not tracked in the checked file set.",
      "Restore package.json to the tracked repository file set.",
    ));
  } else {
    const text = readRepoFile(context, "package.json");
    let packageJson;
    try {
      packageJson = text === null ? null : JSON.parse(text);
    } catch {
      packageJson = null;
    }
    if (!packageJson || typeof packageJson !== "object") {
      violations.push(violation(
        rule,
        "package.json",
        null,
        "package.json",
        "package.json is missing or is not valid JSON, so canonical validation commands are not reproducible.",
        "Restore valid package.json metadata and canonical scripts.",
      ));
    } else {
      for (const [name, expected] of Object.entries(spec.packageScripts)) {
        const actual = packageJson.scripts?.[name];
        if (actual === expected) continue;
        violations.push(violation(
          rule,
          "package.json",
          null,
          `scripts.${name}`,
          `Canonical script '${name}' must be exactly ${JSON.stringify(expected)}; found ${actual === undefined ? "missing script" : JSON.stringify(actual)}.`,
          "Restore the canonical command or deliberately update package.json and scripts/agent-rules.config.json together.",
        ));
      }
    }
  }

  for (const file of spec.requiredFiles) {
    if (files.has(file)) continue;
    violations.push(violation(
      rule,
      file,
      null,
      file,
      "A canonical proof or reproducibility script is absent from the tracked file set.",
      "Restore the script or deliberately retire it by updating the canonical evidence contract and documentation together.",
    ));
  }

  for (const contract of spec.ignoreContracts) {
    if (!files.has(contract.file)) {
      violations.push(violation(
        rule,
        contract.file,
        null,
        contract.file,
        `The evidence ignore boundary file ${contract.file} is absent from the tracked file set.`,
        "Restore the ignore file so generated evidence, secrets, caches, and logs cannot be committed or deployed accidentally.",
      ));
      continue;
    }
    const text = readRepoFile(context, contract.file);
    const lines = new Set((text ?? "").split(/\r?\n/).map((line) => line.trim()));
    for (const entry of contract.entries) {
      if (lines.has(entry)) continue;
      violations.push(violation(
        rule,
        contract.file,
        null,
        entry,
        `Missing ignore boundary '${entry}': ${contract.reason}`,
        "Restore the exact ignore entry. Generated evidence stays local and untracked; curated source data requires an intentional non-artifact path.",
      ));
    }
  }

  return violations;
}

function checkAgentSwarmContract(context) {
  const rule = "agent-swarm-contract";
  const spec = context.config.agentSwarm;
  const violations = [];
  const files = new Set(context.files);

  if (!files.has(spec.doc)) {
    violations.push(violation(
      rule,
      spec.doc,
      null,
      spec.doc,
      "The swarm prompt/blackboard template is absent from the tracked file set.",
      "Restore docs/agent-swarm.md with the five-section lane contract and machine-readable blackboard template.",
    ));
  } else {
    const text = readRepoFile(context, spec.doc) ?? "";
    let cursor = 0;
    for (const section of spec.requiredSections) {
      const index = text.indexOf(section, cursor);
      if (index === -1) {
        violations.push(violation(
          rule,
          spec.doc,
          null,
          section,
          "A required swarm prompt section is missing or out of order.",
          "Restore the five sections in order: lane identity/goal, ownership boundaries, objective acceptance criteria, exact validation commands, and commit/report contract.",
        ));
      } else {
        cursor = index + section.length;
      }
    }

    const jsonBlock = text.match(/```json\s*\n([\s\S]*?)\n\s*```/);
    if (!jsonBlock) {
      violations.push(violation(
        rule,
        spec.doc,
        null,
        "```json",
        "The swarm template has no parseable JSON blackboard block.",
        "Keep one fenced json blackboard template with stable keys that orchestrators and workers can copy mechanically.",
      ));
    } else {
      let blackboard;
      try {
        blackboard = JSON.parse(jsonBlock[1]);
      } catch {
        blackboard = null;
      }
      const blockIndex = jsonBlock.index ?? 0;
      if (!blackboard || typeof blackboard !== "object" || Array.isArray(blackboard)) {
        violations.push(violation(
          rule,
          spec.doc,
          lineNumberAt(text, blockIndex),
          "json blackboard",
          "The swarm blackboard block is not valid JSON object data.",
          "Make the template valid JSON so prompt generation and lane ledgers can consume it mechanically.",
        ));
      } else {
        for (const key of spec.requiredBlackboardKeys) {
          if (!(key in blackboard)) {
            violations.push(violation(
              rule,
              spec.doc,
              lineNumberAt(text, blockIndex),
              key,
              `The swarm blackboard template is missing required key '${key}'.`,
              "Restore every required blackboard key. Prompts must carry lane identity, ownership, boundaries, acceptance, validation, commit, and report terms.",
            ));
          }
        }
        if (typeof blackboard.lane_id === "string" && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(blackboard.lane_id)) {
          violations.push(violation(
            rule,
            spec.doc,
            lineNumberAt(text, blockIndex),
            blackboard.lane_id,
            "The blackboard lane_id template must remain stable kebab-case.",
            "Use kebab-case lane ids so ledger entries, branches, prompt ids, and reports can be correlated safely.",
          ));
        }
        for (const key of ["owns", "out_of_bounds", "acceptance_criteria", "validation"]) {
          if (blackboard[key] !== undefined && (!Array.isArray(blackboard[key]) || blackboard[key].length === 0 || blackboard[key].some((item) => typeof item !== "string" || !item.trim()))) {
            violations.push(violation(
              rule,
              spec.doc,
              lineNumberAt(text, blockIndex),
              key,
              `Blackboard key '${key}' must be a non-empty string array.`,
              "Keep ownership, boundaries, acceptance criteria, and validation commands machine-readable as arrays of exact strings.",
            ));
          }
        }
        for (const key of ["integration_head", "goal", "commit", "report"]) {
          if (blackboard[key] !== undefined && (typeof blackboard[key] !== "string" || !blackboard[key].trim())) {
            violations.push(violation(
              rule,
              spec.doc,
              lineNumberAt(text, blockIndex),
              key,
              `Blackboard key '${key}' must be a non-empty string.`,
              "Keep the lane goal, commit contract, and report contract explicit in the blackboard template.",
            ));
          }
        }
      }
    }

    for (const phrase of spec.requiredPhrases) {
      if (text.includes(phrase)) continue;
      violations.push(violation(
        rule,
        spec.doc,
        null,
        phrase,
        "A required swarm orchestration invariant is missing from the prompt guidance.",
        "Restore the invariant or change the orchestration contract deliberately in both the template and executable checker.",
      ));
    }
  }

  for (const file of spec.requiredFiles) {
    if (files.has(file)) continue;
    violations.push(violation(
      rule,
      file,
      null,
      file,
      "A canonical agent skill/routing file is absent from the git-visible file set.",
      "Restore the skill file or deliberately retire it by updating AGENTS.md, the swarm contract, and scripts/agent-rules.config.json together.",
    ));
  }

  for (const reference of spec.requiredReferences) {
    if (!files.has(reference.file)) {
      violations.push(violation(
        rule,
        reference.file,
        null,
        reference.file,
        `Required swarm discoverability file ${reference.file} is absent from the tracked file set.`,
        "Restore the referenced file so agents can discover the swarm contract before starting work.",
      ));
      continue;
    }
    const text = readRepoFile(context, reference.file) ?? "";
    if (text.includes(reference.text)) continue;
    violations.push(violation(
      rule,
      reference.file,
      null,
      reference.text,
      `Required swarm documentation reference '${reference.text}' is missing.`,
      "Add the concise reference back so future agents can find the canonical prompt/blackboard and script-index guidance.",
    ));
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
  "no-arbitrary-typography": checkArbitraryTypography,
  "no-pure-white-ui": checkPureWhiteUi,
  "no-one-off-gradients": checkOneOffGradients,
  "no-duplicate-dialog-frames": checkDuplicateDialogFrames,
  "no-local-motion-constants": checkLocalMotionConstants,
  "no-inappropriate-rounded-full": checkInappropriateRoundedFull,
  "no-decorative-looping-motion": checkDecorativeLoopingMotion,
  "no-prohibited-mechanics": checkProhibitedMechanics,
  "canonical-proof-evidence": checkCanonicalProofEvidence,
  "agent-swarm-contract": checkAgentSwarmContract,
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

function validateExceptionLedger(entries, name, { categoryPattern = null } = {}) {
  if (entries === undefined) return [];
  if (!Array.isArray(entries)) throw new Error(`scripts/agent-rules.config.json: exceptions.${name} must be an array`);
  return entries.map((entry, index) => {
    const label = `exceptions.${name}[${index}]`;
    if (!entry || typeof entry.file !== "string" || !entry.file.trim()) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.file is required`);
    }
    const file = normalizeRepoPath(entry.file, `${label}.file`);
    if (file.includes("*")) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.file must be an exact file, not a glob`);
    }
    if (typeof entry.match !== "string" || entry.match.trim().length < 4) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.match must be a precise context string`);
    }
    if (!Number.isInteger(entry.line) || entry.line < 1) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.line must be a positive integer documenting the current occurrence`);
    }
    if (!Number.isInteger(entry.count) || entry.count < 1) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.count must be a positive integer regression bound`);
    }
    if (typeof entry.owner !== "string" || entry.owner.trim().length < 3) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.owner must name the owning area`);
    }
    if (!entry.reason || typeof entry.reason !== "string" || entry.reason.trim().length < 12) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.reason must explain the exception`);
    }
    if (typeof entry.category !== "string" || entry.category.trim().length < 3) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.category must deliberately categorize the exception`);
    }
    const category = entry.category.trim();
    if (categoryPattern && !categoryPattern.test(category)) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.category '${category}' is not an approved category form`);
    }
    return {
      file,
      line: entry.line,
      match: entry.match.replace(/\s+/g, " ").trim(),
      count: entry.count,
      owner: entry.owner.trim(),
      reason: entry.reason.trim(),
      category,
    };
  });
}

function validateStringArray(value, label, { required = false } = {}) {
  if (value === undefined) {
    if (required) throw new Error(`scripts/agent-rules.config.json: ${label} is required`);
    return [];
  }
  if (!Array.isArray(value)) throw new Error(`scripts/agent-rules.config.json: ${label} must be an array`);
  return value.map((item, index) => {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error(`scripts/agent-rules.config.json: ${label}[${index}] must be a non-empty string`);
    }
    return item.trim();
  });
}

function validateReasonedMechanicEntry(entry, index, label) {
  if (!entry || typeof entry !== "object") throw new Error(`scripts/agent-rules.config.json: ${label}[${index}] must be an object`);
  for (const key of ["mechanic", "reason", "remediation"]) {
    const minimum = key === "mechanic" ? 3 : 8;
    if (typeof entry[key] !== "string" || entry[key].trim().length < minimum) {
      throw new Error(`scripts/agent-rules.config.json: ${label}[${index}].${key} must be an actionable string`);
    }
  }
  return {
    ...entry,
    mechanic: entry.mechanic.trim(),
    reason: entry.reason.trim(),
    remediation: entry.remediation.trim(),
  };
}

function validateProhibitedMechanics(raw) {
  const label = "prohibitedMechanics";
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`scripts/agent-rules.config.json: ${label} must be an object`);
  }
  if (!raw.surfaces || typeof raw.surfaces !== "object" || Array.isArray(raw.surfaces)) {
    throw new Error(`scripts/agent-rules.config.json: ${label}.surfaces must be an object`);
  }
  const surfaces = {};
  for (const [name, patterns] of Object.entries(raw.surfaces)) {
    const list = validateStringArray(patterns, `${label}.surfaces.${name}`, { required: true });
    if (list.length === 0) throw new Error(`scripts/agent-rules.config.json: ${label}.surfaces.${name} must not be empty`);
    surfaces[name] = list.map((pattern, index) => {
      const normalized = normalizeRepoPath(pattern, `${label}.surfaces.${name}[${index}]`);
      return { pattern: normalized, regex: globToRegExp(normalized) };
    });
  }
  if (!surfaces.runtime) throw new Error(`scripts/agent-rules.config.json: ${label}.surfaces.runtime is required`);

  const forbiddenFiles = (raw.forbiddenFiles ?? []).map((entry, index) => {
    const validated = validateReasonedMechanicEntry(entry, index, `${label}.forbiddenFiles`);
    if (typeof entry.path !== "string" || !entry.path.trim()) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.forbiddenFiles[${index}].path is required`);
    }
    const file = normalizeRepoPath(entry.path, `${label}.forbiddenFiles[${index}].path`);
    if (file.includes("*")) throw new Error(`scripts/agent-rules.config.json: ${label}.forbiddenFiles[${index}].path must be exact`);
    return { ...validated, path: file };
  });

  const forbiddenImports = (raw.forbiddenImports ?? []).map((entry, index) => {
    const validated = validateReasonedMechanicEntry(entry, index, `${label}.forbiddenImports`);
    if (typeof entry.fragment !== "string" || entry.fragment.trim().length < 3) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.forbiddenImports[${index}].fragment must be a precise module fragment`);
    }
    return { ...validated, fragment: entry.fragment.trim().toLowerCase() };
  });

  const signatureIds = new Set();
  const signatures = (raw.signatures ?? []).map((entry, index) => {
    const entryLabel = `${label}.signatures[${index}]`;
    const validated = validateReasonedMechanicEntry(entry, index, `${label}.signatures`);
    if (typeof entry.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.id must be a stable kebab-case id`);
    }
    if (signatureIds.has(entry.id)) throw new Error(`scripts/agent-rules.config.json: duplicate prohibited-mechanics signature id '${entry.id}'`);
    signatureIds.add(entry.id);
    if (typeof entry.surface !== "string" || !surfaces[entry.surface]) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.surface must name a configured surface`);
    }
    const identifiers = validateStringArray(entry.identifiers, `${entryLabel}.identifiers`);
    const identifierSubstrings = validateStringArray(entry.identifierSubstrings, `${entryLabel}.identifierSubstrings`).map((part) => part.toLowerCase());
    const literals = validateStringArray(entry.literals, `${entryLabel}.literals`);
    const literalPrefixes = validateStringArray(entry.literalPrefixes, `${entryLabel}.literalPrefixes`);
    if (identifiers.length + identifierSubstrings.length + literals.length + literalPrefixes.length === 0) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel} must define at least one semantic signature`);
    }
    return {
      ...validated,
      id: entry.id,
      surface: entry.surface,
      surfaceRegexes: surfaces[entry.surface].map((surface) => surface.regex),
      identifiers,
      identifierSet: new Set(identifiers),
      identifierSubstrings,
      literals,
      literalSet: new Set(literals),
      literalPrefixes,
    };
  });

  const contractKinds = new Set([
    "type-string-literals",
    "union-object-type-literals",
    "interface-members",
    "interface-property-string-literals",
    "const-string-array",
  ]);
  const contractIds = new Set();
  const apiContracts = (raw.apiContracts ?? []).map((entry, index) => {
    const entryLabel = `${label}.apiContracts[${index}]`;
    if (!entry || typeof entry !== "object") throw new Error(`scripts/agent-rules.config.json: ${entryLabel} must be an object`);
    if (typeof entry.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.id must be a stable kebab-case id`);
    }
    if (contractIds.has(entry.id)) throw new Error(`scripts/agent-rules.config.json: duplicate prohibited-mechanics API contract id '${entry.id}'`);
    contractIds.add(entry.id);
    if (typeof entry.file !== "string" || !entry.file.trim()) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.file is required`);
    }
    if (!contractKinds.has(entry.kind)) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.kind must be one of ${[...contractKinds].join(", ")}`);
    }
    if (typeof entry.name !== "string" || !entry.name.trim()) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.name is required`);
    }
    if (entry.kind === "interface-property-string-literals" && (typeof entry.property !== "string" || !entry.property.trim())) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.property is required for ${entry.kind}`);
    }
    const expected = validateStringArray(entry.expected, `${entryLabel}.expected`, { required: true });
    if (expected.length === 0) throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.expected must not be empty`);
    for (const key of ["reason", "remediation"]) {
      if (typeof entry[key] !== "string" || entry[key].trim().length < 12) {
        throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.${key} must be actionable`);
      }
    }
    return {
      id: entry.id,
      file: normalizeRepoPath(entry.file, `${entryLabel}.file`),
      kind: entry.kind,
      name: entry.name.trim(),
      property: typeof entry.property === "string" ? entry.property.trim() : undefined,
      expected,
      reason: entry.reason.trim(),
      remediation: entry.remediation.trim(),
    };
  });
  if (apiContracts.length === 0) throw new Error(`scripts/agent-rules.config.json: ${label}.apiContracts must not be empty`);

  return {
    surfaces,
    runtimeSurfaceRegexes: surfaces.runtime.map((surface) => surface.regex),
    forbiddenFiles,
    forbiddenImports,
    signatures,
    apiContracts,
  };
}

function validateStringRecord(value, label, { required = false } = {}) {
  if (value === undefined) {
    if (required) throw new Error(`scripts/agent-rules.config.json: ${label} is required`);
    return {};
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`scripts/agent-rules.config.json: ${label} must be an object`);
  }
  const entries = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.${key} must be a non-empty string`);
    }
    entries[key] = item.trim();
  }
  return entries;
}

function validateCanonicalEvidence(raw) {
  const label = "canonicalEvidence";
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`scripts/agent-rules.config.json: ${label} must be an object`);
  }
  const packageScripts = validateStringRecord(raw.packageScripts, `${label}.packageScripts`, { required: true });
  const requiredCanonicalScripts = [
    "check:agent-rules",
    "typecheck",
    "test",
    "build",
    "verify",
    "visual:proof",
    "perf",
    "world:build",
    "world:validate",
  ];
  for (const name of requiredCanonicalScripts) {
    if (!packageScripts[name]) throw new Error(`scripts/agent-rules.config.json: ${label}.packageScripts.${name} is required`);
  }
  const requiredFiles = validateStringArray(raw.requiredFiles, `${label}.requiredFiles`, { required: true })
    .map((file, index) => normalizeRepoPath(file, `${label}.requiredFiles[${index}]`));
  if (requiredFiles.length === 0) throw new Error(`scripts/agent-rules.config.json: ${label}.requiredFiles must not be empty`);
  if (!Array.isArray(raw.ignoreContracts) || raw.ignoreContracts.length === 0) {
    throw new Error(`scripts/agent-rules.config.json: ${label}.ignoreContracts must be a non-empty array`);
  }
  const ignoreContracts = raw.ignoreContracts.map((entry, index) => {
    const entryLabel = `${label}.ignoreContracts[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel} must be an object`);
    }
    if (typeof entry.file !== "string" || !entry.file.trim()) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.file is required`);
    }
    const file = normalizeRepoPath(entry.file, `${entryLabel}.file`);
    if (file.includes("*")) throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.file must be exact`);
    const entries = validateStringArray(entry.entries, `${entryLabel}.entries`, { required: true });
    if (entries.length === 0) throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.entries must not be empty`);
    if (typeof entry.reason !== "string" || entry.reason.trim().length < 12) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.reason must explain the boundary`);
    }
    return { file, entries, reason: entry.reason.trim() };
  });
  return { packageScripts, requiredFiles, ignoreContracts };
}

function validateAgentSwarm(raw) {
  const label = "agentSwarm";
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`scripts/agent-rules.config.json: ${label} must be an object`);
  }
  if (typeof raw.doc !== "string" || !raw.doc.trim()) {
    throw new Error(`scripts/agent-rules.config.json: ${label}.doc is required`);
  }
  const doc = normalizeRepoPath(raw.doc, `${label}.doc`);
  if (!doc.startsWith("docs/agent-") || !doc.endsWith(".md")) {
    throw new Error(`scripts/agent-rules.config.json: ${label}.doc must be a focused docs/agent-*.md file`);
  }
  const requiredSections = validateStringArray(raw.requiredSections, `${label}.requiredSections`, { required: true });
  if (requiredSections.length !== 5) {
    throw new Error(`scripts/agent-rules.config.json: ${label}.requiredSections must contain exactly the five lane-prompt sections`);
  }
  const requiredBlackboardKeys = validateStringArray(raw.requiredBlackboardKeys, `${label}.requiredBlackboardKeys`, { required: true });
  for (const key of ["lane_id", "integration_head", "goal", "owns", "out_of_bounds", "acceptance_criteria", "validation", "commit", "report"]) {
    if (!requiredBlackboardKeys.includes(key)) {
      throw new Error(`scripts/agent-rules.config.json: ${label}.requiredBlackboardKeys must include ${key}`);
    }
  }
  const requiredPhrases = validateStringArray(raw.requiredPhrases, `${label}.requiredPhrases`, { required: true });
  if (requiredPhrases.length === 0) throw new Error(`scripts/agent-rules.config.json: ${label}.requiredPhrases must not be empty`);
  const requiredFiles = validateStringArray(raw.requiredFiles, `${label}.requiredFiles`, { required: true })
    .map((file, index) => normalizeRepoPath(file, `${label}.requiredFiles[${index}]`));
  if (requiredFiles.length === 0) throw new Error(`scripts/agent-rules.config.json: ${label}.requiredFiles must not be empty`);
  if (!Array.isArray(raw.requiredReferences)) {
    throw new Error(`scripts/agent-rules.config.json: ${label}.requiredReferences must be an array`);
  }
  const requiredReferences = raw.requiredReferences.map((entry, index) => {
    const entryLabel = `${label}.requiredReferences[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel} must be an object`);
    }
    if (typeof entry.file !== "string" || !entry.file.trim()) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.file is required`);
    }
    if (typeof entry.text !== "string" || entry.text.trim().length < 4) {
      throw new Error(`scripts/agent-rules.config.json: ${entryLabel}.text must be a precise reference string`);
    }
    return {
      file: normalizeRepoPath(entry.file, `${entryLabel}.file`),
      text: entry.text.trim(),
    };
  });
  return { doc, requiredSections, requiredBlackboardKeys, requiredPhrases, requiredFiles, requiredReferences };
}

function loadConfig() {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(configPath, "utf8"));
  } catch (error) {
    throw new Error(`Unable to load scripts/agent-rules.config.json: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const roundedCategory = /^(?:radial|progress|badge|legacy)-[a-z0-9-]+$/;
  const loopingCategory = /^(?:loading|progress|boot|decorative)-[a-z0-9-]+$/;
  return {
    prohibitedMechanics: validateProhibitedMechanics(parsed.prohibitedMechanics),
    canonicalEvidence: validateCanonicalEvidence(parsed.canonicalEvidence),
    agentSwarm: validateAgentSwarm(parsed.agentSwarm),
    allowlists: {
      rawColors: validateAllowlist(parsed.allowlists?.rawColors, "rawColors"),
      rawButtons: validateAllowlist(parsed.allowlists?.rawButtons, "rawButtons"),
    },
    exceptions: {
      arbitraryTypography: validateExceptionLedger(parsed.exceptions?.arbitraryTypography, "arbitraryTypography"),
      pureWhiteUi: validateExceptionLedger(parsed.exceptions?.pureWhiteUi, "pureWhiteUi"),
      oneOffGradients: validateExceptionLedger(parsed.exceptions?.oneOffGradients, "oneOffGradients"),
      dialogFrames: validateExceptionLedger(parsed.exceptions?.dialogFrames, "dialogFrames"),
      localMotionConstants: validateExceptionLedger(parsed.exceptions?.localMotionConstants, "localMotionConstants"),
      roundedFull: validateExceptionLedger(parsed.exceptions?.roundedFull, "roundedFull", { categoryPattern: roundedCategory }),
      decorativeLoopingMotion: validateExceptionLedger(parsed.exceptions?.decorativeLoopingMotion, "decorativeLoopingMotion", { categoryPattern: loopingCategory }),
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
      raw = execFileSync("git", ["-C", options.root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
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
  if (id === "canonical-proof-evidence") {
    const spec = config.canonicalEvidence;
    const scriptsText = Object.entries(spec.packageScripts).map(([name, command]) => `  - ${name}: ${command}`).join("\n");
    const filesText = spec.requiredFiles.map((file) => `  - ${file}`).join("\n");
    const ignoreText = spec.ignoreContracts
      .map((contract) => `  ${contract.file}:\n${contract.entries.map((entry) => `    - ${entry}`).join("\n")}`)
      .join("\n");
    return `${id}\n\n${help.summary}\n\nScope:\n  ${help.scope}\n\nCanonical package scripts:\n${scriptsText}\n\nCanonical proof/reproducibility files:\n${filesText}\n\nGenerated-evidence ignore boundaries:\n${ignoreText}\n\nRemediation:\n  ${help.remediation}\n\nExamples:\n  node scripts/check-agent-rules.mjs --rule ${id}\n  node scripts/check-agent-rules.mjs --rule ${id} --json\n`;
  }
  if (id === "agent-swarm-contract") {
    const spec = config.agentSwarm;
    const sectionsText = spec.requiredSections.map((section) => `  - ${section}`).join("\n");
    const keysText = spec.requiredBlackboardKeys.map((key) => `  - ${key}`).join("\n");
    const filesText = spec.requiredFiles.map((file) => `  - ${file}`).join("\n");
    const referencesText = spec.requiredReferences.map((entry) => `  - ${entry.file} must reference ${entry.text}`).join("\n") || "  none";
    return `${id}\n\n${help.summary}\n\nScope:\n  ${help.scope}\n\nTemplate:\n  ${spec.doc}\n\nRequired sections in order:\n${sectionsText}\n\nRequired blackboard keys:\n${keysText}\n\nCanonical agent skill files:\n${filesText}\n\nDiscoverability references:\n${referencesText}\n\nRemediation:\n  ${help.remediation}\n\nExamples:\n  node scripts/check-agent-rules.mjs --rule ${id}\n  node scripts/check-agent-rules.mjs --rule ${id} --json\n`;
  }
  if (id === "no-prohibited-mechanics") {
    const spec = config.prohibitedMechanics;
    const surfaceText = Object.entries(spec.surfaces)
      .map(([name, entries]) => `  ${name}:\n${entries.map((entry) => `    - ${entry.pattern}`).join("\n")}`)
      .join("\n");
    const forbiddenFileText = spec.forbiddenFiles.map((entry) => `  - ${entry.path}: ${entry.reason}`).join("\n") || "  none";
    const importText = spec.forbiddenImports.map((entry) => `  - module fragment ${JSON.stringify(entry.fragment)}: ${entry.reason}`).join("\n") || "  none";
    const signatureText = spec.signatures
      .map((entry) => {
        const identifiers = entry.identifiers.length ? ` identifiers=${entry.identifiers.join(", ")}` : "";
        const substrings = entry.identifierSubstrings.length ? ` identifier-substrings=${entry.identifierSubstrings.join(", ")}` : "";
        const literals = entry.literals.length ? ` literals=${entry.literals.map((value) => JSON.stringify(value)).join(", ")}` : "";
        const prefixes = entry.literalPrefixes.length ? ` literal-prefixes=${entry.literalPrefixes.map((value) => JSON.stringify(value)).join(", ")}` : "";
        return `  - ${entry.id} [${entry.surface}]:${identifiers}${substrings}${literals}${prefixes}`;
      })
      .join("\n") || "  none";
    const contractText = spec.apiContracts
      .map((entry) => `  - ${entry.id}: ${entry.file} ${entry.name}${entry.property ? `.${entry.property}` : ""} (${entry.kind}) exactly [${entry.expected.join(", ")}]`)
      .join("\n") || "  none";
    return `${id}\n\n${help.summary}\n\nScope:\n  ${help.scope}\n\nProtected surfaces:\n${surfaceText}\n\nForbidden runtime files:\n${forbiddenFileText}\n\nForbidden runtime imports:\n${importText}\n\nSemantic signatures (no exceptions, zero inventory):\n${signatureText}\n\nExact API contracts (no exceptions, zero inventory):\n${contractText}\n\nRemediation:\n  ${help.remediation}\n\nExamples:\n  node scripts/check-agent-rules.mjs --rule ${id}\n  node scripts/check-agent-rules.mjs --rule ${id} --json\n`;
  }
  const entries = id === "no-raw-colors" ? config.allowlists.rawColors : id === "no-unauthorized-raw-buttons" ? config.allowlists.rawButtons : [];
  const allowlistText = entries.length
    ? entries.map((entry) => `  - ${entry.file}${entry.match && entry.match !== "*" ? ` when context contains ${JSON.stringify(entry.match)}` : ""}: ${entry.reason}`).join("\n")
    : "  none";
  const exceptionKey = {
    "no-arbitrary-typography": "arbitraryTypography",
    "no-pure-white-ui": "pureWhiteUi",
    "no-one-off-gradients": "oneOffGradients",
    "no-duplicate-dialog-frames": "dialogFrames",
    "no-local-motion-constants": "localMotionConstants",
    "no-inappropriate-rounded-full": "roundedFull",
    "no-decorative-looping-motion": "decorativeLoopingMotion",
  }[id];
  const exceptions = exceptionKey ? config.exceptions[exceptionKey] : [];
  const exceptionText = exceptions.length
    ? exceptions.map((entry) => `  - ${entry.file}:${entry.line} (${entry.category}, owner: ${entry.owner}, count <= ${entry.count}) when context contains ${JSON.stringify(entry.match)}: ${entry.reason}`).join("\n")
    : "  none";
  return `${id}\n\n${help.summary}\n\nScope:\n  ${help.scope}\n\nRemediation:\n  ${help.remediation}\n\nExecutable allowlists:\n${allowlistText}\n\nCount-bounded exceptions:\n${exceptionText}\n\nExamples:\n  node scripts/check-agent-rules.mjs --rule ${id}\n  node scripts/check-agent-rules.mjs --rule ${id} --json\n`;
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
  const context = { root, files, config, fileText: new Map(), tsSources: new Map() };
  const inventory = {};
  const violations = selectedRules
    .flatMap((rule) => {
      const result = RULE_CHECKS[rule](context);
      if (Array.isArray(result)) return result;
      inventory[rule] = result.inventory;
      return result.violations;
    })
    .sort((a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
  const payload = {
    ok: violations.length === 0,
    filesChecked: files.length,
    rules: selectedRules,
    violationCount: violations.length,
    violations,
    inventory,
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
