#!/usr/bin/env node
/**
 * Builds the static website catalog (`site/data/catalog.json`) and userscript
 * index (`site/data/mtl-index.json`) directly from VNDB's official daily
 * database dump (`https://dl.vndb.org/dump/vndb-db-latest.tar.zst`).
 *
 * Zero npm dependencies. Requires `curl`, `tar`, and `zstd` on PATH
 * (all preinstalled on GitHub Actions ubuntu-latest, or pass `--dump-dir <dir>`
 * if you already extracted the dump locally).
 *
 * Usage:
 *   node scripts/build-site-data.mjs
 *   node scripts/build-site-data.mjs --dump-dir ./extracted --out-dir ./site/data
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

const DUMP_URL = 'https://dl.vndb.org/dump/vndb-db-latest.tar.zst';

function parseArgs(argv) {
  const args = { dumpDir: null, outDir: 'site/data', overrides: 'overrides/models.json' };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--dump-dir' && argv[i + 1]) args.dumpDir = argv[++i];
    else if (argv[i] === '--out-dir' && argv[i + 1]) args.outDir = argv[++i];
    else if (argv[i] === '--overrides' && argv[i + 1]) args.overrides = argv[++i];
  }
  return args;
}

function loadOverrides(overridesPath) {
  const empty = { releases: {}, vns: {} };
  if (!overridesPath || !fs.existsSync(overridesPath)) return empty;
  try {
    const raw = JSON.parse(fs.readFileSync(overridesPath, 'utf8'));
    return {
      releases: raw && typeof raw.releases === 'object' && raw.releases ? raw.releases : {},
      vns: raw && typeof raw.vns === 'object' && raw.vns ? raw.vns : {},
    };
  } catch (err) {
    console.warn(`Warning: failed to parse overrides file ${overridesPath}:`, err.message);
    return empty;
  }
}

function cleanModelName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    // These codenames only exist in Gemini 4: keep one filter entry per model
    .replace(/^Gemini (Neon|Argon|Carbon|Hydrogen)$/i, 'Gemini 4 $1');
}

function modelFamily(modelName) {
  const m = String(modelName || '').toLowerCase();
  if (/claude|opus|sonnet|haiku|fable/.test(m)) return 'Claude';
  if (/\bgpt\b|chatgpt|\bsol\b|\bastra\b|\bluna\b|\bo[134](?:\b|-)/.test(m)) return 'GPT / OpenAI';
  if (/gemini/.test(m)) return 'Gemini';
  if (/deepseek/.test(m)) return 'DeepSeek';
  if (/grok/.test(m)) return 'Grok';
  if (/\bglm\b/.test(m)) return 'GLM';
  if (/qwen/.test(m)) return 'Qwen';
  if (/gemma/.test(m)) return 'Gemma';
  if (/llama/.test(m)) return 'Llama';
  if (/mistral|mixtral/.test(m)) return 'Mistral';
  if (/kimi|moonshot/.test(m)) return 'Kimi';
  if (/minimax/.test(m)) return 'MiniMax';
  if (/sakura/.test(m)) return 'SakuraLLM';
  if (/ollama|lm studio|koboldcpp|local llm/.test(m)) return 'Local LLM';
  if (/unnamed llm/.test(m)) return 'Unnamed LLM';
  if (/deepl/.test(m)) return 'DeepL';
  if (/sugoi/.test(m)) return 'Sugoi';
  if (/google translate|google mtl|\bgtl\b/.test(m)) return 'Google Translate';
  if (/papago|yandex|bing|baidu|systran|nllb|mtl engine|translation engine/.test(m)) return 'Other MT';
  return 'Other';
}

/**
 * Extracts normalized AI / MT model names from VNDB release notes.
 * Strips URLs and BBCode tags first to avoid false positives.
 */
function extractModelsFromNotes(rawNotes) {
  if (!rawNotes) return [];
  const text = rawNotes
    .replace(/\[url=[^\]]*\]/gi, ' ')
    .replace(/\[\/?url\]/gi, ' ')
    .replace(/\[\/?(?:b|i|u|s)\]/gi, '')
    .replace(/\[\/?(?:spoiler|code|quote|raw)\]/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    // Drop negated mentions ("Machine translation (not GPT)", "no AI was used", "non-DeepL")
    .replace(
      /\b(?:not|non|no|without|never)[\s-]+(?:(?:using|use|used|an?|the|any)\s+)?(?:chat[\s-]?)?(?:gpt|ai|llms?|deepl|claude|gemini|deepseek|grok|qwen|google(?:\s+translate)?)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return [];

  const found = new Set();

  // Helper to collect regex matches with a normalizer
  const matchAll = (re, fmt) => {
    for (const m of text.matchAll(re)) {
      const val = cleanModelName(fmt(m));
      if (val) found.add(val);
    }
  };

  const titleCase = (s) => s[0].toUpperCase() + s.slice(1).toLowerCase();
  const normClaudeVer = (v) => v.replace('-', '.');

  // --- Claude (Opus / Sonnet / Haiku / Claude X.Y, including API IDs like claude-3-5-sonnet-20241022) ---
  let hasSpecificClaude = false;
  // "Claude 3.5 Sonnet", "claude-3-5-sonnet-20241022", "Claude 3.7 Sonnet / Haiku"
  matchAll(
    /\bclaude[\s-]*(\d{1,2}(?:[.-]\d{1,2})?)[\s-]*(opus|sonnet|haiku|fable)(?:\s*(?:\/|\+|&|\band\b)\s*(opus|sonnet|haiku|fable))?\b/gi,
    (m) => {
      hasSpecificClaude = true;
      const ver = normClaudeVer(m[1]);
      if (m[3]) found.add(`Claude ${titleCase(m[3])} ${ver}`);
      return `Claude ${titleCase(m[2])} ${ver}`;
    }
  );
  // "Claude Opus 4.5", "claude-sonnet-4-6", "Opus 4.5", "Sonnet 3.5"
  matchAll(
    /\b(?:claude[\s-]*)?(opus|sonnet|haiku|fable)[\s-]*(\d{1,2}(?:[.-]\d{1,2})?)\b/gi,
    (m) => {
      const ver = normClaudeVer(m[2]);
      const major = Number(ver.split('.')[0]);
      if (!Number.isFinite(major) || major < 1 || major > 20) return '';
      // "Fable" is also an ordinary word / game title: only accept it as a Claude tier in a Claude context
      if (m[1].toLowerCase() === 'fable' && !/\bclaude\b/i.test(text)) return '';
      hasSpecificClaude = true;
      return `Claude ${titleCase(m[1])} ${ver}`;
    }
  );
  // Shorthand "<ver> Sonnet/Opus/Haiku" without repeated "Claude" (e.g. "Claude 3.5 Sonnet + 3.7 Sonnet")
  matchAll(
    /\b(\d{1,2}(?:[.-]\d{1,2})?)[\s-]*(opus|sonnet|haiku|fable)\b/gi,
    (m) => {
      const ver = normClaudeVer(m[1]);
      const major = Number(ver.split('.')[0]);
      if (!Number.isFinite(major) || major < 1 || major > 20) return '';
      if (m[2].toLowerCase() === 'fable' && !/\bclaude\b/i.test(text)) return '';
      hasSpecificClaude = true;
      return `Claude ${titleCase(m[2])} ${ver}`;
    }
  );
  // Bare "Claude 3.5" / "Claude 4" (only if not followed by tier or sub-version already captured)
  matchAll(
    /\bclaude[\s-]*(\d{1,2}(?:\.\d{1,2})?)(?![.-]\d|[\s-]*(?:opus|sonnet|haiku|fable))\b/gi,
    (m) => {
      const major = Number(m[1].split('.')[0]);
      if (!Number.isFinite(major) || major < 1 || major > 20) return '';
      hasSpecificClaude = true;
      return `Claude ${m[1]}`;
    }
  );
  if (!hasSpecificClaude && /\bclaude\b/i.test(text)) {
    found.add('Claude');
  }

  // --- GPT / OpenAI (GPT-4o, GPT-5, GPT-6 Astra, GPT-6.2 Sol, o1/o3/o4, ChatGPT) ---
  let hasSpecificGpt = false;
  const normGptVer = (v) => v.toLowerCase().replace(/\.0$/, '');
  const normGptTier = (t) => (t.toLowerCase() === 'tubo' ? 'Turbo' : titleCase(t));
  // "GPT Sol 6.2", "ChatGPT Astra 6"
  matchAll(
    /\b(?:chat[\s-]?)?gpt[\s-]*(sol|astra|luna)[\s-]*(\d{1,2}(?:\.\d{1,2})?)\b/gi,
    (m) => {
      hasSpecificGpt = true;
      return `GPT-${normGptVer(m[2])} ${titleCase(m[1])}`;
    }
  );
  // "GPT-4o", "GPT-6.1 Sol", "ChatGPT 6 Astra", "GPT 6.0 LUNA HIGH", "GPT-3.5-Tubo-1106", "GPT-4o / mini"
  matchAll(
    /\b(?:chat[\s-]?)?gpt[\s-]*(\d{1,2}(?:\.\d{1,2})?[a-z]?)(?:[\s-]*(mini|nano|turbo|tubo|pro|astra|sol|luna|codex))?(?:\s*(?:\/|\+|&|\band\b)\s*(mini|nano|turbo|pro|astra|sol|luna|codex))?\b/gi,
    (m) => {
      hasSpecificGpt = true;
      const ver = normGptVer(m[1]);
      if (m[3]) found.add(`GPT-${ver} ${normGptTier(m[3])}`);
      if (m[2]) return `GPT-${ver} ${normGptTier(m[2])}`;
      return `GPT-${ver}`;
    }
  );
  // Follow-on GPT shorthand in the same note, e.g. "GPT-4o + 4o-mini" or "GPT-4o and 4.1 mini"
  if (/\b(?:gpt|chatgpt|openai)\b/i.test(text)) {
    matchAll(
      /(?:\+|\/|&|,|\band\b|\bor\b|\bwith\b)\s*(\d{1,2}(?:\.\d{1,2})?o|\d{1,2}\.\d{1,2})[\s-]*(mini|nano|turbo|pro|astra|sol|luna)\b/gi,
      (m) => {
        const ver = normGptVer(m[1]);
        const major = Number(ver.replace(/[a-z]+$/i, '').split('.')[0]);
        if (!Number.isFinite(major) || major < 3 || major > 20) return '';
        // Skip if this is actually a Gemini tier like "2.5 Pro" in a mixed note
        if (m[2].toLowerCase() === 'pro' && /\bgemini\b/i.test(text) && major < 4) return '';
        hasSpecificGpt = true;
        return `GPT-${ver} ${titleCase(m[2])}`;
      }
    );
  }
  // Standalone "Sol 6.2" or "Astra 6.2" (common in 2026 VNDB notes)
  matchAll(/\b(sol|astra)[\s-]+(\d{1,2}\.\d{1,2})\b/gi, (m) => {
    hasSpecificGpt = true;
    return `GPT-${normGptVer(m[2])} ${titleCase(m[1])}`;
  });
  // "Luna 6.2" is only accepted when the note is clearly about GPT (Luna is a common name / LunaTranslator)
  if (/\b(?:chat[\s-]?)?gpt\b|\bopenai\b/i.test(text)) {
    matchAll(/\bluna[\s-]+(\d{1,2}\.\d{1,2})\b/gi, (m) => {
      hasSpecificGpt = true;
      return `GPT-${normGptVer(m[1])} Luna`;
    });
  }
  // OpenAI o1/o3/o4 (explicit "OpenAI o3" or unambiguous "o3-mini" / "o4-mini" / "o1-pro")
  matchAll(/\bopenai[\s-]*(o[134](?:-(?:mini|pro|preview))?)\b/gi, (m) => {
    hasSpecificGpt = true;
    return `OpenAI ${m[1].toLowerCase()}`;
  });
  matchAll(/\b(o[134]-(?:mini|pro|preview))\b/gi, (m) => {
    hasSpecificGpt = true;
    return `OpenAI ${m[1].toLowerCase()}`;
  });
  if (!hasSpecificGpt && /\b(?:chat[\s-]?gpt|gpt)\b/i.test(text)) {
    found.add('ChatGPT / GPT');
  }

  // --- Gemini (Gemini 4 Neon, Gemini Carbon, Gemini 2.5 Pro/Flash, etc.) ---
  let hasSpecificGemini = false;
  const normGeminiVer = (v) => v.replace(/^([3-9]\d*)\.0$/, '$1');
  const normGeminiTier = (t) => {
    const low = t.toLowerCase().replace(/[\s-]+/g, ' ').trim();
    if (low === 'flash lite') return 'Flash-Lite';
    return titleCase(low);
  };
  // Standard "Gemini 2.5 Pro", "Gemini 2.5 Pro / Flash", "Gemini 3.0 Pro + Flash-Lite"
  matchAll(
    /\bgemini[\s-]+(\d{1,2}(?:\.\d{1,2})?)(?:[\s-]*(flash(?:[\s-]*lite)?|pro|ultra|neon|carbon|argon|hydrogen|lite))?(?:\s*(?:\/|\+|&|\band\b)\s*(flash(?:[\s-]*lite)?|pro|ultra|neon|carbon|argon|hydrogen|lite))?\b/gi,
    (m) => {
      hasSpecificGemini = true;
      const ver = normGeminiVer(m[1]);
      if (m[3]) found.add(`Gemini ${ver} ${normGeminiTier(m[3])}`);
      if (m[2]) return `Gemini ${ver} ${normGeminiTier(m[2])}`;
      return `Gemini ${ver}`;
    }
  );
  // Reversed "Gemini Pro 2.5" / "Gemini Flash 2.0"
  matchAll(
    /\bgemini[\s-]+(flash(?:[\s-]*lite)?|pro|ultra|neon|carbon|argon|hydrogen)[\s-]+(\d{1,2}(?:\.\d{1,2})?)\b/gi,
    (m) => {
      const verNum = Number(m[2]);
      if (!Number.isFinite(verNum) || verNum < 1 || verNum >= 10) return '';
      hasSpecificGemini = true;
      return `Gemini ${normGeminiVer(m[2])} ${normGeminiTier(m[1])}`;
    }
  );
  // Unversioned "Gemini Neon", "Gemini Carbon", "Gemini Pro", "Gemini Flash"
  // (only if not followed by a version number already captured above)
  matchAll(
    /\bgemini[\s-]+(neon|carbon|argon|hydrogen|pro|flash|ultra)(?![\s-]+\d)/gi,
    (m) => {
      hasSpecificGemini = true;
      return `Gemini ${normGeminiTier(m[1])}`;
    }
  );
  // Follow-on Gemini versions in the same note where "Gemini" isn't repeated,
  // e.g. "Gemini 3 Pro on Google AI studio + 2.5 Flash" or "Gemini 2.5 Pro / 2.5 Flash"
  if (/\bgemini\b/i.test(text)) {
    const nonGeminiPrefixRe =
      /(?:\b(?:glm|chatglm|gpt|claude|deepseek|qwen|grok|llama|gemma|mistral|mixtral|kimi|sakura|openai|sonnet|opus|haiku|o[134]|ver|version|patch|rev|build|win|windows|android|ios|mac|renpy|unity|unreal|python|node|adobe)|(?:\b|^)v)[\s-]*$/i;
    for (const m of text.matchAll(
      /\b(\d{1,2}(?:\.\d{1,2})?)[\s-]*(flash(?:[\s-]*lite)?|pro|ultra|neon|carbon|argon|hydrogen)(?:\s*(?:\/|\+|&|\band\b)\s*(flash(?:[\s-]*lite)?|pro|ultra|neon|carbon|argon|hydrogen))?\b/gi
    )) {
      const verNum = Number(m[1]);
      if (!Number.isFinite(verNum) || verNum < 1 || verNum >= 10) continue;
      const before = text.slice(Math.max(0, m.index - 24), m.index);
      if (/[\d.]$/.test(before)) continue; // tail of a longer version ("V4.1 Flash" must not yield "1 Flash")
      if (/\bgemini[\s-]*$/i.test(before)) continue; // already matched above
      if (nonGeminiPrefixRe.test(before)) continue;
      hasSpecificGemini = true;
      const ver = normGeminiVer(m[1]);
      found.add(`Gemini ${ver} ${normGeminiTier(m[2])}`);
      if (m[3]) found.add(`Gemini ${ver} ${normGeminiTier(m[3])}`);
    }
    // Reversed follow-on, e.g. "Gemini Pro 2.5 + Flash 2.0" (require connector so "Gemini 2.5 Pro 3 times" never matches)
    for (const m of text.matchAll(
      /(?:\+|\/|&|,|\band\b|\bor\b|\bwith\b)\s*(flash(?:[\s-]*lite)?|pro|ultra|neon|carbon|argon|hydrogen)[\s-]+(\d{1,2}(?:\.\d{1,2})?)\b/gi
    )) {
      const verNum = Number(m[2]);
      if (!Number.isFinite(verNum) || verNum < 1 || verNum >= 10) continue;
      hasSpecificGemini = true;
      found.add(`Gemini ${normGeminiVer(m[2])} ${normGeminiTier(m[1])}`);
    }
  }
  // "Google LLM" / "Google's latest LLM" / "Google AI Studio" is Gemini
  if (!hasSpecificGemini && /\bgoogle(?:'s)?[\s-]+(?:(?:latest|newest|own)\s+)?(?:llm|ai[\s-]*studio)\b/i.test(text)) {
    found.add('Gemini');
  }
  if (!hasSpecificGemini && /\bgemini\b/i.test(text)) {
    found.add('Gemini');
  }

  // --- DeepSeek ---
  let hasSpecificDs = false;
  matchAll(
    /\bdeepseek[\s-]*(?:v[\s-]*)?(\d{1,2}(?:\.\d{1,2})?|r\d{1,2}(?:\.\d{1,2})?)(?:[\s-]*(flash|pro|terminus|exp))?\b/gi,
    (m) => {
      hasSpecificDs = true;
      return `DeepSeek ${m[1].toUpperCase()}${m[2] ? ' ' + titleCase(m[2]) : ''}`;
    }
  );
  // Follow-on DeepSeek models in the same note, e.g. "DeepSeek V3 and R1" or "DeepSeek R1 + V3.2"
  if (/\bdeepseek\b/i.test(text)) {
    matchAll(
      /(?:\+|\/|&|,|\band\b|\bor\b|\bwith\b)\s*(?:v[\s-]*(\d{1,2}(?:\.\d{1,2})?)|(r\d{1,2}(?:\.\d{1,2})?))(?:[\s-]*(flash|pro))?\b/gi,
      (m) => {
        const ver = (m[1] || m[2] || '').toUpperCase();
        if (!ver) return '';
        // "tested with v1.01" is a game version, not DeepSeek: real V-models are V2+ with a single-digit minor
        if (m[1] && (Number(m[1].split('.')[0]) < 2 || /\.\d{2}/.test(m[1]))) return '';
        hasSpecificDs = true;
        return `DeepSeek ${ver}${m[3] ? ' ' + titleCase(m[3]) : ''}`;
      }
    );
  }
  if (!hasSpecificDs && /\bdeepseek\b/i.test(text)) {
    found.add('DeepSeek');
  }

  // --- Grok ---
  let hasSpecificGrok = false;
  matchAll(/\bgrok[\s-]*(\d{1,2}(?:\.\d{1,2})?)\b/gi, (m) => {
    hasSpecificGrok = true;
    return `Grok ${m[1]}`;
  });
  if (!hasSpecificGrok && /\bgrok\b/i.test(text)) {
    found.add('Grok');
  }

  // --- GLM ---
  let hasSpecificGlm = false;
  matchAll(
    /\b(?:chat)?glm[\s-]*(\d{1,2}(?:\.\d{1,2})?)(?:[\s-]*(flash|air|plus|pro))?\b/gi,
    (m) => {
      hasSpecificGlm = true;
      if (m[2]) return `GLM-${m[1]} ${titleCase(m[2])}`;
      return `GLM-${m[1]}`;
    }
  );
  if (!hasSpecificGlm && /\b(?:chatglm|glm)\b/i.test(text)) {
    found.add('GLM');
  }

  // --- Qwen ---
  let hasSpecificQwen = false;
  matchAll(/\bqwen[\s-]*(\d{1,2}(?:\.\d{1,2})?)\b/gi, (m) => {
    hasSpecificQwen = true;
    return `Qwen ${m[1]}`;
  });
  if (!hasSpecificQwen && /\bqwen\b/i.test(text)) {
    found.add('Qwen');
  }

  // --- Gemma / Llama / Mistral / Kimi / MiniMax / SakuraLLM ---
  // Gemma & Llama: require version or explicit model/LLM context to avoid character/word false positives
  matchAll(/\bgemma[\s-]*(\d{1,2}(?:\.\d{1,2})?)\b/gi, (m) => `Gemma ${m[1]}`);
  if (
    ![...found].some((x) => x.startsWith('Gemma')) &&
    (/\bgemma[\s-]*(?:\d+b|llm|model|ai|instruct|it)\b/i.test(text) || /\bgoogle[\s-]*gemma\b/i.test(text))
  ) {
    found.add('Gemma');
  }

  matchAll(/\bllama[\s-]*(\d{1,2}(?:\.\d{1,2})?)\b/gi, (m) => `Llama ${m[1]}`);
  if (
    ![...found].some((x) => x.startsWith('Llama')) &&
    (/\bllama[\s-]*(?:\d+b|cpp|llm|model|ai|instruct)\b/i.test(text) || /\bmeta[\s-]*llama\b/i.test(text))
  ) {
    found.add('Llama');
  }

  if (/\bmistral|mixtral\b/i.test(text)) found.add('Mistral');

  // Kimi (Moonshot AI): require version or explicit AI/LLM context so Japanese word "kimi" never false-matches
  let hasSpecificKimi = false;
  matchAll(/\bkimi[\s-]*(k\d{1,2}(?:\.\d{1,2})?)\b/gi, (m) => {
    hasSpecificKimi = true;
    return `Kimi ${m[1].toUpperCase()}`;
  });
  if (
    !hasSpecificKimi &&
    (/\bkimi[\s-]*(?:ai|llm|instruct|thinking|chat|moonshot)\b/i.test(text) ||
      /\bmoonshot[\s-]*kimi\b/i.test(text))
  ) {
    found.add('Kimi');
  }

  if (/\bminimax\b/i.test(text)) found.add('MiniMax');

  // SakuraLLM: require explicit "SakuraLLM" or parameter/version suffix (e.g. Sakura-14B, Sakura-1.0)
  // so Japanese word/name "Sakura" (Sakura no Uta, Sakura Musubi, etc.) never false-matches
  if (
    /\bsakura[\s-]?llm\b/i.test(text) ||
    /\bsakura[\s-]*(?:0\.\d+|1\.\d+|v\d+(?:\.\d+)?|7b|13b|14b|32b|72b)\b/i.test(text)
  ) {
    found.add('SakuraLLM');
  }

  // --- Classic MT engines ---
  if (/\bdeepl\b/i.test(text)) found.add('DeepL');
  if (/\bsugoi(?:\s*translator)?\b/i.test(text)) found.add('Sugoi Translator');
  if (/\bgoogle\s*(?:translate|tl|mtl)\b/i.test(text)) found.add('Google Translate');
  if (/\bpapago\b/i.test(text)) found.add('Papago');
  if (/\byandex(?:\s*translate)?\b/i.test(text)) found.add('Yandex Translate');
  if (/\btranslation engine generation\s*v\b/i.test(text)) found.add('Translation Engine Gen V');

  // --- Local LLM runners (the model itself is usually unnamed) ---
  if (/\bollama\b/i.test(text)) found.add('Ollama (local LLM)');
  if (/\blm[\s-]?studio\b/i.test(text)) found.add('LM Studio (local LLM)');
  if (/\bkobold[\s-]?cpp\b/i.test(text)) found.add('KoboldCpp (local LLM)');

  // --- Gemini codenames written without "Gemini" ("Neon for proofreading") ---
  // They are ordinary words too, so require the capitalised form and another sign of AI use,
  // and skip known titles ("Neon Genesis", "Neon White", "Noise of Neon").
  if (found.size || /\bllms?\b|\bgoogle\b/i.test(text)) {
    for (const m of text.matchAll(/(?<!\bof )\b(Neon|Argon|Carbon|Hydrogen)\b(?! (?:Genesis|White)\b)/g)) {
      found.add(`Gemini 4 ${m[1]}`);
    }
    if ([...found].some((x) => /^Gemini.*(?:Neon|Argon|Carbon|Hydrogen)$/.test(x))) {
      found.delete('Gemini');
      found.delete('Gemini 4');
    }
  }

  // --- Notes that clearly say an LLM was used but never name it ---
  if (!found.size && /\bllms?\b|\bllm[\s-](?:translated|translation|refined|based|made)\b/i.test(text)) {
    found.add('Unnamed LLM');
  }

  return Array.from(found).slice(0, 8);
}

function unescapePg(val) {
  if (val === undefined || val === null || val === '\\N') return '';
  if (!val.includes('\\')) return val;
  return val.replace(/\\([ntrb\\])/g, (_, ch) => {
    if (ch === 'n') return '\n';
    if (ch === 't') return '\t';
    if (ch === 'r') return '\r';
    if (ch === 'b') return '\b';
    return '\\';
  });
}

function cleanTagDescription(raw) {
  if (!raw) return '';
  const cleaned = raw
    .replace(/\[spoiler\][\s\S]*?\[\/spoiler\]/gi, '(spoiler)')
    .replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
    .replace(/\[\/?(?:url|b|i|u|s|raw|code|quote)[^\]]*\]/gi, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= 180) return cleaned;
  return cleaned.slice(0, 177).replace(/\s+\S*$/, '') + '…';
}

function toIntDate(val) {
  if (!val || val === '\\N') return 0;
  const digits = val.replace(/-/g, '');
  if (/^\d{8}$/.test(digits)) {
    const n = Number(digits);
    return n >= 99999999 ? 0 : n;
  }
  if (/^\d{6}$/.test(digits)) return Number(digits) * 100;
  if (/^\d{4}$/.test(digits)) return Number(digits) * 10000;
  return 0;
}

function toNum(val, fallback = 0) {
  if (!val || val === '\\N') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

async function readTsv(filePath, onRow) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (!line) continue;
    onRow(line.split('\t'));
  }
}

function hasTable(dumpDir, tableName) {
  return (
    fs.existsSync(path.join(dumpDir, 'db', tableName)) &&
    fs.existsSync(path.join(dumpDir, 'db', `${tableName}.header`))
  );
}

function readHeaderMap(dumpDir, tableName) {
  const headerPath = path.join(dumpDir, 'db', `${tableName}.header`);
  const cols = fs.readFileSync(headerPath, 'utf8').trim().split('\t');
  const map = {};
  cols.forEach((c, i) => {
    map[c] = i;
  });
  return map;
}

let dumpDate = null;

function downloadAndExtractTables(workDir) {
  const archivePath = path.join(workDir, 'vndb-db-latest.tar.zst');
  console.log(`Downloading ${DUMP_URL} ...`);
  // "latest" redirects to vndb-db-YYYY-MM-DD.tar.zst; remember that date
  const finalUrl = execFileSync(
    'curl',
    ['-fsSL', '-o', archivePath, '-w', '%{url_effective}', DUMP_URL],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }
  );
  const dm = /(\d{4}-\d{2}-\d{2})\.tar\.zst/.exec(finalUrl);
  if (dm) dumpDate = dm[1];

  const tables = [
    'releases_titles',
    'releases_vn',
    'releases',
    'releases_platforms',
    'entry_meta',
    'vn',
    'vn_titles',
    'images',
    'tags',
    'tags_parents',
    'tags_vn',
    'chars',
    'chars_names',
    'chars_vns',
  ];

  // List archive members so optional tables never fail extraction
  const listing = execFileSync(
    'tar',
    ['--use-compress-program=zstd', '-tf', archivePath],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  );
  const available = new Set(listing.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));

  const toExtract = [];
  for (const t of tables) {
    for (const member of [`db/${t}`, `db/${t}.header`]) {
      if (available.has(member)) toExtract.push(member);
    }
  }

  console.log(`Extracting ${toExtract.length / 2} tables from dump...`);
  execFileSync(
    'tar',
    ['--use-compress-program=zstd', '-xf', archivePath, '-C', workDir, ...toExtract],
    { stdio: 'inherit' }
  );
}

// VNDB text -> plain text: spoilers and source credits dropped, BBCode and links removed
function cleanDescription(raw, max) {
  const text = String(raw || '')
    .replace(/\[spoiler\][\s\S]*?(?:\[\/spoiler\]|$)/gi, '')
    .replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
    .replace(/\[(?:from|translated|edited|taken|based|source)\b[^\]]*\]/gi, '')
    .replace(/\[\/?(?:url|b|i|u|s|raw|code|quote)[^\]]*\]/gi, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

/**
 * Story context for the LLM eval packets: synopsis and spoiler-free cast of every VN that has a
 * hosted script. Written to script-context.json as { [vid]: { desc, cast: [{ name, latin, sex, role }] } }.
 */
async function writeScriptContext(workDir, outDir) {
  const scriptIndex = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'site', 'scripts', 'index.json');
  if (!fs.existsSync(scriptIndex)) return;
  const out = {};
  for (const s of JSON.parse(fs.readFileSync(scriptIndex, 'utf8')).scripts || []) {
    if (!s.url) out[s.vid] = { desc: '', cast: [] };
  }

  const vCol = readHeaderMap(workDir, 'vn');
  if (vCol.description !== undefined) {
    await readTsv(path.join(workDir, 'db', 'vn'), (cols) => {
      const ctx = out[cols[vCol.id]];
      if (ctx) ctx.desc = cleanDescription(unescapePg(cols[vCol.description]), 1200);
    });
  }

  if (['chars', 'chars_names', 'chars_vns'].every((t) => hasTable(workDir, t))) {
    const roleOrder = ['main', 'primary', 'side', 'appears'];
    /** @type {Map<string, Map<string, any>>} vid -> cid -> cast member */
    const castByVn = new Map();
    /** @type {Map<string, { name: string, latin: string, sex: string }>} */
    const people = new Map();
    const cvCol = readHeaderMap(workDir, 'chars_vns');
    await readTsv(path.join(workDir, 'db', 'chars_vns'), (cols) => {
      const vid = cols[cvCol.vid];
      if (!out[vid] || cols[cvCol.spoil] !== '0') return;
      const cid = cols[cvCol.id];
      if (!people.has(cid)) people.set(cid, { name: '', latin: '', sex: '' });
      if (!castByVn.has(vid)) castByVn.set(vid, new Map());
      const cast = castByVn.get(vid);
      const role = cols[cvCol.role];
      // One row per release: keep the most prominent role
      if (!cast.has(cid) || roleOrder.indexOf(role) < roleOrder.indexOf(cast.get(cid))) cast.set(cid, role);
    });
    const cCol = readHeaderMap(workDir, 'chars');
    await readTsv(path.join(workDir, 'db', 'chars'), (cols) => {
      const p = people.get(cols[cCol.id]);
      if (!p) return;
      // Leave sex out when it is a plot twist: either pronoun can then be right
      const twist = cCol.spoil_sex !== undefined && cols[cCol.spoil_sex] !== '\\N' && cols[cCol.spoil_sex] !== cols[cCol.sex];
      const sex = cols[cCol.sex];
      if (!twist && (sex === 'm' || sex === 'f')) p.sex = sex;
    });
    const cnCol = readHeaderMap(workDir, 'chars_names');
    await readTsv(path.join(workDir, 'db', 'chars_names'), (cols) => {
      const p = people.get(cols[cnCol.id]);
      if (!p || (p.name && cols[cnCol.lang] !== 'ja')) return;
      p.name = unescapePg(cols[cnCol.name]);
      p.latin = unescapePg(cols[cnCol.latin]);
    });
    for (const [vid, cast] of castByVn) {
      out[vid].cast = [...cast]
        .map(([cid, role]) => ({ ...people.get(cid), role }))
        .filter((c) => c.name)
        .sort((a, b) => roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role))
        .slice(0, 24);
    }
  }

  const file = path.join(outDir, 'script-context.json');
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(`Wrote ${file} (${Object.keys(out).length} VNs with scripts)`);
}

async function main() {
  const args = parseArgs(process.argv);
  let workDir = args.dumpDir;
  let cleanup = false;

  if (!workDir) {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vndb-mtl-site-'));
    cleanup = true;
    downloadAndExtractTables(workDir);
  }

  try {
    // 1. Scan db/releases_titles -> collect MTL (rid, lang, title) AND human (rid -> Set<lang>)
    const rtCol = readHeaderMap(workDir, 'releases_titles');
    /** @type {Map<string, Map<string, string>>} rid -> Map<lang, title> */
    const mtlReleaseLangs = new Map();
    /** @type {Map<string, Set<string>>} rid -> Set<humanLang> */
    const humanReleaseLangs = new Map();

    await readTsv(path.join(workDir, 'db', 'releases_titles'), (cols) => {
      const rid = cols[rtCol.id];
      const lang = cols[rtCol.lang];
      if (!rid || !lang) return;
      const isMtl = cols[rtCol.mtl] === 't';
      if (isMtl) {
        const latin = rtCol.latin !== undefined ? unescapePg(cols[rtCol.latin]) : '';
        const title = rtCol.title !== undefined ? unescapePg(cols[rtCol.title]) : '';
        let map = mtlReleaseLangs.get(rid);
        if (!map) {
          map = new Map();
          mtlReleaseLangs.set(rid, map);
        }
        map.set(lang, latin || title);
      } else {
        let set = humanReleaseLangs.get(rid);
        if (!set) {
          set = new Set();
          humanReleaseLangs.set(rid, set);
        }
        set.add(lang);
      }
    });
    console.log(`Found ${mtlReleaseLangs.size.toLocaleString()} releases with at least one MTL language.`);

    // 2. Scan db/releases_vn -> find all VN IDs that have at least one MTL release
    const rvCol = readHeaderMap(workDir, 'releases_vn');
    /** @type {Set<string>} */
    const mtlVnIds = new Set();
    /** @type {Map<string, Array<{ rid: string, rtype: string }>>} vid -> MTL releases */
    const vnMtlRelLinks = new Map();
    /** @type {Map<string, Set<string>>} rid -> Set<vid> (for all releases linked to MTL VNs) */
    const relToMtlVns = new Map();

    // First pass on releases_vn: discover all MTL VN IDs
    await readTsv(path.join(workDir, 'db', 'releases_vn'), (cols) => {
      const rid = cols[rvCol.id];
      if (!mtlReleaseLangs.has(rid)) return;
      const vid = cols[rvCol.vid];
      if (!vid) return;
      mtlVnIds.add(vid);
      let list = vnMtlRelLinks.get(vid);
      if (!list) {
        list = [];
        vnMtlRelLinks.set(vid, list);
      }
      list.push({ rid, rtype: cols[rvCol.rtype] || '' });
    });
    console.log(`Found ${mtlVnIds.size.toLocaleString()} unique VNs with at least one MTL release.`);

    // Second pass on releases_vn: collect ALL releases (human + MTL) for those MTL VNs
    // so we know human languages, earliest release date, and platforms per VN
    /** @type {Map<string, Set<string>>} vid -> Set<humanLang> */
    const vnHumanLangs = new Map();
    /** @type {Map<string, boolean>} rid -> hasCompleteLink */
    const relIsComplete = new Map();

    await readTsv(path.join(workDir, 'db', 'releases_vn'), (cols) => {
      const vid = cols[rvCol.vid];
      if (!mtlVnIds.has(vid)) return;
      const rid = cols[rvCol.id];
      const rtype = cols[rvCol.rtype] || '';

      let vset = relToMtlVns.get(rid);
      if (!vset) {
        vset = new Set();
        relToMtlVns.set(rid, vset);
      }
      vset.add(vid);

      if (rtype === 'complete') relIsComplete.set(rid, true);

      // Human languages on this release. Only complete releases count: a partial human TL may
      // never be finished, so it shouldn't hide the VN from "MTL-only" or mark it "Human + MTL".
      const hLangs = humanReleaseLangs.get(rid);
      if (hLangs && rtype === 'complete') {
        let set = vnHumanLangs.get(vid);
        if (!set) {
          set = new Set();
          vnHumanLangs.set(vid, set);
        }
        for (const l of hLangs) set.add(l);
      }
    });

    // Free humanReleaseLangs memory
    humanReleaseLangs.clear();

    // 3. Scan db/releases -> metadata + notes for all releases linked to MTL VNs
    const overrides = loadOverrides(args.overrides);
    const rCol = readHeaderMap(workDir, 'releases');
    /** @type {Map<string, { patch: boolean, official: boolean, released: number, title: string, models: string[] }>} */
    const mtlReleaseMeta = new Map();
    /** @type {Map<string, number>} vid -> earliest release date (YYYYMMDD) */
    const vnEarliestDate = new Map();
    let releasesWithModels = 0;

    await readTsv(path.join(workDir, 'db', 'releases'), (cols) => {
      const rid = cols[rCol.id];
      const linkedVns = relToMtlVns.get(rid);
      if (!linkedVns) return;

      const released = toIntDate(cols[rCol.released]);
      if (mtlReleaseLangs.has(rid)) {
        const notes = rCol.notes !== undefined ? unescapePg(cols[rCol.notes]) : '';
        const overrideModels = Array.isArray(overrides.releases[rid])
          ? overrides.releases[rid].map(cleanModelName).filter(Boolean)
          : null;
        const models = overrideModels && overrideModels.length > 0
          ? overrideModels
          : extractModelsFromNotes(notes);
        if (models.length > 0) releasesWithModels++;

        mtlReleaseMeta.set(rid, {
          patch: cols[rCol.patch] === 't',
          official: cols[rCol.official] === 't',
          released,
          title: rCol.title !== undefined ? unescapePg(cols[rCol.title]) : '',
          models,
        });
      }

      if (released > 0 && relIsComplete.get(rid)) {
        for (const vid of linkedVns) {
          const prev = vnEarliestDate.get(vid) || 0;
          if (prev === 0 || released < prev) {
            vnEarliestDate.set(vid, released);
          }
        }
      }
    });
    console.log(`Detected AI/MT model info on ${releasesWithModels.toLocaleString()} MTL releases.`);

    // Optional: db/entry_meta -> the day each MTL release was added to VNDB (not its release date)
    /** @type {Map<string, number>} rid -> YYYYMMDD */
    const relAdded = new Map();
    if (hasTable(workDir, 'entry_meta')) {
      const emCol = readHeaderMap(workDir, 'entry_meta');
      if (emCol.created !== undefined) {
        await readTsv(path.join(workDir, 'db', 'entry_meta'), (cols) => {
          const rid = cols[emCol.id];
          if (mtlReleaseLangs.has(rid)) relAdded.set(rid, toIntDate(cols[emCol.created]));
        });
      }
    }

    // 4. Optional: db/releases_platforms -> platforms per MTL VN
    /** @type {Map<string, Set<string>>} */
    const vnPlatforms = new Map();
    if (hasTable(workDir, 'releases_platforms')) {
      const rpCol = readHeaderMap(workDir, 'releases_platforms');
      await readTsv(path.join(workDir, 'db', 'releases_platforms'), (cols) => {
        const rid = cols[rpCol.id];
        const linkedVns = relToMtlVns.get(rid);
        if (!linkedVns) return;
        const plat = cols[rpCol.platform];
        if (!plat) return;
        for (const vid of linkedVns) {
          let set = vnPlatforms.get(vid);
          if (!set) {
            set = new Set();
            vnPlatforms.set(vid, set);
          }
          set.add(plat);
        }
      });
    }

    // 5. Scan db/vn -> core VN metadata
    /** @type {Map<string, object>} */
    const vnCore = new Map();
    /** @type {Set<string>} */
    const neededImages = new Set();

    if (hasTable(workDir, 'vn')) {
      const vCol = readHeaderMap(workDir, 'vn');
      await readTsv(path.join(workDir, 'db', 'vn'), (cols) => {
        const vid = cols[vCol.id];
        if (!mtlVnIds.has(vid)) return;

        const img =
          (vCol.c_image !== undefined && cols[vCol.c_image] !== '\\N' && cols[vCol.c_image]) ||
          (vCol.image !== undefined && cols[vCol.image] !== '\\N' && cols[vCol.image]) ||
          '';
        if (img) neededImages.add(img);

        let rating = toNum(vCol.c_rating !== undefined ? cols[vCol.c_rating] : '', 0);
        // Normalize rating to 0..1000 scale (e.g. 860 = 8.60)
        if (rating > 0 && rating <= 100) rating = Math.round(rating * 10);

        const vc = toNum(vCol.c_votecount !== undefined ? cols[vCol.c_votecount] : '', 0);
        const len = toNum(vCol.length !== undefined ? cols[vCol.length] : '', 0);
        const lenMin = toNum(vCol.c_length !== undefined ? cols[vCol.c_length] : '', 0);
        const olang = vCol.olang !== undefined ? unescapePg(cols[vCol.olang]) : '';
        const alias = vCol.alias !== undefined ? unescapePg(cols[vCol.alias]).replace(/\n+/g, ', ') : '';
        const title = vCol.title !== undefined ? unescapePg(cols[vCol.title]) : '';

        vnCore.set(vid, {
          id: vid,
          t: title,
          ot: '',
          al: alias.slice(0, 140),
          ol: olang,
          r: rating,
          vc,
          len,
          lm: lenMin,
          img,
          sx: 0,
          vl: 0,
        });
      });
    }

    // 6. Optional: db/vn_titles -> primary romanized title + original title
    if (hasTable(workDir, 'vn_titles')) {
      const vtCol = readHeaderMap(workDir, 'vn_titles');
      await readTsv(path.join(workDir, 'db', 'vn_titles'), (cols) => {
        const vid = cols[vtCol.id];
        const vn = vnCore.get(vid);
        if (!vn) return;
        const lang = cols[vtCol.lang];
        const title = unescapePg(cols[vtCol.title]);
        const latin = vtCol.latin !== undefined ? unescapePg(cols[vtCol.latin]) : '';

        if (lang === vn.ol) {
          if (!vn.t) vn.t = latin || title;
          if (!vn.ot && title && title !== vn.t) vn.ot = title;
        } else if (lang === 'en' && !vn.t) {
          vn.t = latin || title;
        }
      });
    }

    // 7. Optional: db/images -> sexual/violence rating for cover blur
    if (hasTable(workDir, 'images') && neededImages.size > 0) {
      const iCol = readHeaderMap(workDir, 'images');
      /** @type {Map<string, { sx: number, vl: number }>} */
      const imgFlags = new Map();
      await readTsv(path.join(workDir, 'db', 'images'), (cols) => {
        const id = cols[iCol.id];
        if (!neededImages.has(id)) return;
        let sx = toNum(iCol.c_sexual_avg !== undefined ? cols[iCol.c_sexual_avg] : '', 0);
        let vl = toNum(iCol.c_violence_avg !== undefined ? cols[iCol.c_violence_avg] : '', 0);
        // Dump stores 0..200 smallint; normalize to 0..2 with 2 decimals
        if (sx > 2) sx = Math.round(sx) / 100;
        if (vl > 2) vl = Math.round(vl) / 100;
        // VNDB only makes a cv.t thumbnail when the image exceeds the 256x400 thumbnail box
        const w = toNum(iCol.width !== undefined ? cols[iCol.width] : '', 9999);
        const h = toNum(iCol.height !== undefined ? cols[iCol.height] : '', 9999);
        imgFlags.set(id, { sx: Number(sx.toFixed(2)), vl: Number(vl.toFixed(2)), nt: w <= 256 && h <= 400 });
      });
      for (const vn of vnCore.values()) {
        if (!vn.img) continue;
        const f = imgFlags.get(vn.img);
        if (f) {
          vn.sx = f.sx;
          vn.vl = f.vl;
          if (f.nt) vn.nt = 1;
        }
      }
    }

    // 8. Optional: db/tags + db/tags_parents + db/tags_vn -> full tag taxonomy & direct VN tags
    /** @type {Map<string, { id: string, name: string, cat: string, aliases: string, desc: string, applicable: boolean, defaultspoil: number, parents: string[] }>} */
    const allTags = new Map();
    if (hasTable(workDir, 'tags')) {
      const tCol = readHeaderMap(workDir, 'tags');
      await readTsv(path.join(workDir, 'db', 'tags'), (cols) => {
        const id = cols[tCol.id];
        if (!id) return;
        if (tCol.searchable !== undefined && cols[tCol.searchable] === 'f') return;
        const name = unescapePg(cols[tCol.name]);
        const cat = tCol.cat !== undefined ? cols[tCol.cat] : 'cont';
        const rawAlias = tCol.alias !== undefined ? unescapePg(cols[tCol.alias]) : '';
        const aliases = rawAlias
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
          .join(', ')
          .slice(0, 160);
        const desc = tCol.description !== undefined ? cleanTagDescription(unescapePg(cols[tCol.description])) : '';
        const applicable = tCol.applicable !== undefined ? cols[tCol.applicable] !== 'f' : true;
        const defaultspoil = toNum(tCol.defaultspoil !== undefined ? cols[tCol.defaultspoil] : '0', 0);
        allTags.set(id, { id, name, cat, aliases, desc, applicable, defaultspoil, parents: [] });
      });
    }

    if (hasTable(workDir, 'tags_parents') && allTags.size > 0) {
      const tpCol = readHeaderMap(workDir, 'tags_parents');
      /** @type {Map<string, Array<{ parent: string, main: boolean }>>} */
      const parentEdges = new Map();
      await readTsv(path.join(workDir, 'db', 'tags_parents'), (cols) => {
        const id = cols[tpCol.id];
        const parent = cols[tpCol.parent];
        if (!id || !parent || !allTags.has(id) || !allTags.has(parent)) return;
        const isMain = tpCol.main !== undefined && cols[tpCol.main] === 't';
        let list = parentEdges.get(id);
        if (!list) {
          list = [];
          parentEdges.set(id, list);
        }
        list.push({ parent, main: isMain });
      });
      for (const [id, list] of parentEdges.entries()) {
        // Put primary (main=t) parent first
        list.sort((a, b) => Number(b.main) - Number(a.main));
        const tagObj = allTags.get(id);
        if (tagObj) tagObj.parents = list.map((x) => x.parent);
      }
    }

    /** @type {Map<string, Map<string, { sum: number, cnt: number, spoilSum: number, spoilCnt: number }>>} vid -> tagId -> score */
    const vnTagScores = new Map();
    if (hasTable(workDir, 'tags_vn') && allTags.size > 0) {
      const tvCol = readHeaderMap(workDir, 'tags_vn');
      await readTsv(path.join(workDir, 'db', 'tags_vn'), (cols) => {
        const vid = cols[tvCol.vid];
        if (!mtlVnIds.has(vid)) return;
        if (tvCol.ignore !== undefined && cols[tvCol.ignore] === 't') return;
        if (tvCol.lie !== undefined && cols[tvCol.lie] === 't') return;
        const tag = cols[tvCol.tag];
        const tagMeta = allTags.get(tag);
        if (!tagMeta) return;
        const vote = toNum(cols[tvCol.vote], 0);
        const rawSpoil = tvCol.spoiler !== undefined ? cols[tvCol.spoiler] : '\\N';
        const spoil = rawSpoil === '\\N' || rawSpoil === '' ? tagMeta.defaultspoil : toNum(rawSpoil, 0);

        let tmap = vnTagScores.get(vid);
        if (!tmap) {
          tmap = new Map();
          vnTagScores.set(vid, tmap);
        }
        let rec = tmap.get(tag);
        if (!rec) {
          rec = { sum: 0, cnt: 0, spoilSum: 0, spoilCnt: 0 };
          tmap.set(tag, rec);
        }
        rec.sum += vote;
        rec.cnt += 1;
        rec.spoilSum += spoil;
        rec.spoilCnt += 1;
      });
    }

    // 9. Assemble final catalog + userscript mtl-index
    const usedTags = {};
    const byLangIndex = {};
    const langCounts = {};
    const modelCounts = {};
    const familyCounts = {};
    const vnsOut = [];

    for (const vid of mtlVnIds) {
      const core = vnCore.get(vid) || {
        id: vid,
        t: vid,
        ot: '',
        al: '',
        ol: '',
        r: 0,
        vc: 0,
        len: 0,
        lm: 0,
        img: '',
        sx: 0,
        vl: 0,
      };

      const links = vnMtlRelLinks.get(vid) || [];
      const mtlByLang = {};
      const vnOverrideModels = Array.isArray(overrides.vns[vid])
        ? overrides.vns[vid].map(cleanModelName).filter(Boolean)
        : [];

      for (const { rid, rtype } of links) {
        const langsMap = mtlReleaseLangs.get(rid);
        if (!langsMap) continue;
        const meta = mtlReleaseMeta.get(rid) || { patch: false, official: false, released: 0, title: '', models: [] };
        const isComplete = rtype === 'complete';
        const relModels = meta.models && meta.models.length > 0 ? meta.models : vnOverrideModels;

        for (const [lang, relTitle] of langsMap.entries()) {
          if (!mtlByLang[lang]) {
            mtlByLang[lang] = { p: 0, f: 0, o: 0, u: 0, c: 0, d: 0, r: [] };
          }
          const e = mtlByLang[lang];
          if (meta.patch) e.p = 1;
          else e.f = 1;
          if (meta.official) e.o = 1;
          else e.u = 1;
          if (isComplete) e.c = 1;
          if (meta.released > e.d) e.d = meta.released;

          if (!e.r.some((x) => x[0] === rid)) {
            const relTuple = [
              rid,
              (relTitle || meta.title || rid).slice(0, 100),
              meta.patch ? 1 : 0,
              meta.official ? 1 : 0,
              isComplete ? 1 : 0,
              meta.released,
            ];
            if (relModels.length > 0) relTuple.push(relModels);
            e.r.push(relTuple);
          }
        }
      }

      // Count unique models/families per VN for stats
      const vnModelsSeen = new Set();
      const vnFamiliesSeen = new Set();
      for (const e of Object.values(mtlByLang)) {
        for (const rel of e.r) {
          const mods = rel[6] || [];
          for (const m of mods) {
            vnModelsSeen.add(m);
            vnFamiliesSeen.add(modelFamily(m));
          }
        }
      }
      for (const m of vnModelsSeen) modelCounts[m] = (modelCounts[m] || 0) + 1;
      for (const f of vnFamiliesSeen) familyCounts[f] = (familyCounts[f] || 0) + 1;

      // Sort each language's releases newest first and cap at 12
      for (const [lang, e] of Object.entries(mtlByLang)) {
        e.r.sort((a, b) => b[5] - a[5]);
        if (e.r.length > 12) e.r.length = 12;

        langCounts[lang] = (langCounts[lang] || 0) + 1;
        if (!byLangIndex[lang]) byLangIndex[lang] = {};
        byLangIndex[lang][vid] = {
          p: e.p,
          f: e.f,
          o: e.o,
          u: e.u,
          c: e.c,
          d: e.d,
          r: e.r.slice(0, 8).map((x) => x[0]),
        };
      }

      // Direct tags by weighted score (avg * log2(cnt + 1.5)), grouped by spoiler level
      const tags0 = [];
      const tags1 = [];
      const tags2 = [];
      const tmap = vnTagScores.get(vid);
      if (tmap) {
        const ranked0 = [];
        const ranked1 = [];
        const ranked2 = [];
        for (const [tid, rec] of tmap.entries()) {
          const avg = rec.sum / rec.cnt;
          if (avg < 0.5) continue;
          const score = avg * Math.log2(rec.cnt + 1.5);
          const spoilLevel = Math.min(2, Math.max(0, Math.round(rec.spoilSum / rec.spoilCnt)));
          if (spoilLevel === 0) ranked0.push({ tid, score });
          else if (spoilLevel === 1) ranked1.push({ tid, score });
          else ranked2.push({ tid, score });
        }
        ranked0.sort((a, b) => b.score - a.score);
        ranked1.sort((a, b) => b.score - a.score);
        ranked2.sort((a, b) => b.score - a.score);
        for (const item of ranked0.slice(0, 80)) tags0.push(item.tid);
        for (const item of ranked1.slice(0, 30)) tags1.push(item.tid);
        for (const item of ranked2.slice(0, 30)) tags2.push(item.tid);
      }

      const humanLangs = Array.from(vnHumanLangs.get(vid) || []).sort();
      const platforms = Array.from(vnPlatforms.get(vid) || []).sort();
      const relDate = vnEarliestDate.get(vid) || 0;

      const vnRecord = {
        id: core.id,
        t: core.t || core.id,
        ol: core.ol,
        r: core.r,
        vc: core.vc,
        len: core.len,
        rel: relDate,
        hl: humanLangs,
        pl: platforms,
        tg: tags0,
        mtl: mtlByLang,
      };
      if (tags1.length) vnRecord.tg1 = tags1;
      if (tags2.length) vnRecord.tg2 = tags2;
      if (core.ot) vnRecord.ot = core.ot;
      if (core.al) vnRecord.al = core.al;
      if (core.img) vnRecord.img = core.img;
      if (core.sx > 0) vnRecord.sx = core.sx;
      if (core.vl > 0) vnRecord.vl = core.vl;
      if (core.nt) vnRecord.nt = 1; // cover has no thumbnail; use the full-size image

      vnsOut.push(vnRecord);
    }

    // Build full searchable tag taxonomy for tags.json
    // Tuple: [name, cat, parents[], aliases, desc, applicable(0 if meta-only)]
    // Descriptions go to a separate tag-desc.json (loaded lazily) to keep tags.json small.
    const tagDescs = {};
    for (const [tid, t] of allTags.entries()) {
      if (t.desc) tagDescs[tid] = t.desc;
      const tuple = [t.name, t.cat, t.parents, t.aliases, ''];
      if (!t.applicable) tuple.push(0);
      else {
        while (tuple.length > 3 && tuple[tuple.length - 1] === '') tuple.pop();
      }
      usedTags[tid] = tuple;
    }

    // Default sort by latest MTL date desc, then Bayesian rating desc
    vnsOut.sort((a, b) => (b.r - a.r) || (b.vc - a.vc));

    const updatedAt = new Date().toISOString();
    const outDir = path.resolve(args.outDir);
    fs.mkdirSync(outDir, { recursive: true });

    const tagsPath = path.join(outDir, 'tags.json');
    const tagsPayload = {
      updatedAt,
      source: 'vndb-db-latest.tar.zst',
      tags: usedTags,
    };
    fs.writeFileSync(tagsPath, JSON.stringify(tagsPayload));

    const catalogPath = path.join(outDir, 'catalog.json');
    const catalogPayload = {
      updatedAt,
      dumpDate,
      source: 'vndb-db-latest.tar.zst',
      stats: {
        totalVns: vnsOut.length,
        totalMtlReleases: mtlReleaseLangs.size,
        releasesWithModels,
        byLang: langCounts,
        models: modelCounts,
        modelFamilies: familyCounts,
      },
      recent: buildRecent(vnsOut, { vnMtlRelLinks, mtlReleaseLangs, mtlReleaseMeta, relAdded, overrides }),
      vns: vnsOut,
    };
    const catalogJson = JSON.stringify(catalogPayload);
    fs.writeFileSync(catalogPath, catalogJson);

    fs.writeFileSync(path.join(outDir, 'tag-desc.json'), JSON.stringify({ updatedAt, descs: tagDescs }));

    // Small first-page snapshot so the default view renders before the full catalog arrives
    const firstPayload = buildFirstPage(catalogPayload, usedTags, Buffer.byteLength(catalogJson));
    fs.writeFileSync(path.join(outDir, 'first.json'), JSON.stringify(firstPayload));
    console.log(`Wrote first.json (${firstPayload.vns.length} VNs, ${(Buffer.byteLength(JSON.stringify(firstPayload)) / 1024).toFixed(1)} KB)`);

    await writeScriptContext(workDir, outDir);

    const indexPath = path.join(outDir, 'mtl-index.json');
    const indexPayload = {
      updatedAt,
      source: 'vndb-db-latest.tar.zst',
      byLang: byLangIndex,
    };
    fs.writeFileSync(indexPath, JSON.stringify(indexPayload));

    console.log(`Wrote ${catalogPath} (${(fs.statSync(catalogPath).size / 1024).toFixed(1)} KB)`);
    console.log(`Wrote ${tagsPath} (${(fs.statSync(tagsPath).size / 1024).toFixed(1)} KB, ${allTags.size.toLocaleString()} tags)`);
    console.log(`Wrote ${indexPath} (${(fs.statSync(indexPath).size / 1024).toFixed(1)} KB)`);
    console.log(
      'Languages:',
      Object.entries(langCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([l, c]) => `${l}:${c}`)
        .join(', ')
    );
  } finally {
    if (cleanup) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

/**
 * "Recently added to VNDB" lists, per MTL language plus 'all': newest additions first, one row
 * per VN. Other releases of that VN added within a week of the newest one are folded into its row.
 * Releases get added long after they came out, and the default sort (release date) buries those.
 * Row: r = release, v = VN, t = VN title, rt = release title, a = added, d = released (YYYYMMDD),
 * l = MTL languages, m = models, x = other release IDs in the row.
 */
const RECENT_SIZE = 30;
const RECENT_PREVIEW_SIZE = 10; // rows shown before "Show more"; same number in app.js
function buildRecent(vns, { vnMtlRelLinks, mtlReleaseLangs, mtlReleaseMeta, relAdded, overrides }) {
  const day = (n) => Date.UTC(Math.floor(n / 10000), (Math.floor(n / 100) % 100) - 1, n % 100) / 864e5;
  const all = [];
  for (const vn of vns) {
    const vnModels = (overrides.vns[vn.id] || []).map(cleanModelName).filter(Boolean);
    for (const { rid } of vnMtlRelLinks.get(vn.id) || []) {
      const added = relAdded.get(rid);
      const meta = mtlReleaseMeta.get(rid);
      if (!added || !meta) continue;
      all.push({ rid, vn, added, meta, models: meta.models.length ? meta.models : vnModels });
    }
  }
  // Same day: a higher release ID was added later
  all.sort((a, b) => b.added - a.added || Number(b.rid.slice(1)) - Number(a.rid.slice(1)));

  const out = {};
  for (const { rid, vn, added, meta, models } of all) {
    const titles = mtlReleaseLangs.get(rid);
    for (const lang of ['all', ...titles.keys()]) {
      const rows = out[lang] || (out[lang] = new Map());
      const row = rows.get(vn.id);
      if (row) {
        if (row.r === rid || day(row.a) - day(added) > 7) continue;
        (row.x || (row.x = [])).push(rid);
        row.m = [...new Set([...(row.m || []), ...models])];
        row.l = [...new Set([...row.l, ...titles.keys()])];
      } else if (rows.size < RECENT_SIZE) {
        const title = (lang !== 'all' && titles.get(lang)) || [...titles.values()].find(Boolean) || meta.title || '';
        rows.set(vn.id, {
          r: rid, v: vn.id, t: vn.t, rt: title.slice(0, 100), a: added, d: meta.released,
          l: [...titles.keys()], m: [...models],
        });
      }
    }
  }
  for (const lang of Object.keys(out)) out[lang] = [...out[lang].values()];
  return out;
}

/**
 * First-page snapshot for the default view (English, newest released MTL first, no filters).
 * It mirrors the app's default sort exactly: max English MTL release date desc, then
 * Bayesian rating desc, then votes desc, with ties kept in catalog order (stable sort).
 * The VNs keep their catalog order so the app's own stable sort gives the identical page.
 */
const FIRST_PAGE_SIZE = 48;
function buildFirstPage(catalog, usedTags, catalogBytes) {
  const lang = 'en';
  // The default view hides upcoming releases (TBA = 0, or dated after today), like the app does
  const now = new Date();
  const today = now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
  const ranked = [];
  catalog.vns.forEach((vn, idx) => {
    const e = vn.mtl && vn.mtl[lang];
    const rels = ((e && e.r) || []).filter((r) => r[5] && r[5] <= today);
    if (!rels.length) return;
    const d = rels.reduce((mx, r) => (r[5] > mx ? r[5] : mx), 0);
    ranked.push({ vn, idx, d });
  });
  ranked.sort((a, b) => b.d - a.d || b.vn.r - a.vn.r || b.vn.vc - a.vn.vc || a.idx - b.idx);
  const top = ranked.slice(0, FIRST_PAGE_SIZE).sort((a, b) => a.idx - b.idx);

  const tags = {};
  for (const { vn } of top) {
    for (const tid of (vn.tg || []).slice(0, 7)) {
      if (usedTags[tid] && !tags[tid]) {
        tags[tid] = usedTags[tid]; // descriptions arrive later via tag-desc.json
      }
    }
  }

  const platCounts = {};
  for (const vn of catalog.vns) for (const pl of vn.pl || []) platCounts[pl] = (platCounts[pl] || 0) + 1;

  return {
    updatedAt: catalog.updatedAt,
    lang,
    pageSize: FIRST_PAGE_SIZE,
    total: ranked.length,
    totalVns: catalog.vns.length,
    catalogBytes,
    stats: catalog.stats,
    platCounts,
    recent: { [lang]: (catalog.recent[lang] || []).slice(0, RECENT_PREVIEW_SIZE) },
    tags,
    // Only what a result card needs: the first 7 tags are shown, filtering waits for the full catalog
    vns: top.map(({ vn }) => {
      const { tg1, tg2, ...rest } = vn;
      return { ...rest, tg: (vn.tg || []).slice(0, 7) };
    }),
  };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
