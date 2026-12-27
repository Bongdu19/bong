#!/usr/bin/env node
/**
 * scripts/check-secrets.js
 * 커밋 전(pre-commit) 또는 수동 실행으로 저장소 내 API 키/시크릿 유출을 차단하는 검사기
 *
 * 사용법:
 *   node scripts/check-secrets.js          # 스테이징된 파일 검사 (pre-commit 용)
 *   node scripts/check-secrets.js --all    # 저장소 전체 추적 파일 검사
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const PATTERNS = [
  { name: "Google API Key (AIza...)", re: /AIza[0-9A-Za-z_-]{30,}/g },
  { name: "Google API Key (AQ....)", re: /AQ\.[A-Za-z0-9_-]{30,}/g },
  { name: "Base64-encoded Google Key", re: /(?:QUl6YQ|QVEu)[A-Za-z0-9+/=]{16,}/g },
  { name: "Upstage API Key (up_...)", re: /\bup_[A-Za-z0-9]{15,}\b/g },
  { name: "OpenAI / Anthropic Key (sk-...)", re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: "GitHub Token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { name: "AWS Access Key", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "Supabase Secret Key", re: /\bsb_secret_[A-Za-z0-9_-]{15,}\b/g },
  { name: "Hardcoded API Key Assignment", re: /(?:DEFAULT_API_KEY|defaultApiKey)\s*[:=]\s*["'][^"']{8,}["']/g },
];

const IGNORE_EXT = new Set([
  ".pdf", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp",
  ".woff", ".woff2", ".ttf", ".mp3", ".mp4", ".zip", ".exe"
]);

function mask(s) {
  if (s.length <= 14) return s.slice(0, 4) + "***";
  return s.slice(0, 6) + "..." + s.slice(-4);
}

function getTargetFiles(checkAll) {
  const cmd = checkAll
    ? "git ls-files"
    : "git diff --cached --name-only --diff-filter=ACM";
  const out = execSync(cmd, { encoding: "utf8" }).trim();
  if (!out) return [];
  return out.split(/\r?\n/).filter(Boolean);
}

const checkAll = process.argv.includes("--all");
const files = getTargetFiles(checkAll);
const violations = [];

for (const relPath of files) {
  if (relPath === "scripts/check-secrets.js") continue;
  const ext = path.extname(relPath).toLowerCase();
  if (IGNORE_EXT.has(ext)) continue;
  if (/^sample.*\.json$/i.test(path.basename(relPath))) continue;
  if (!fs.existsSync(relPath)) continue;

  let content = "";
  try {
    const stat = fs.statSync(relPath);
    if (!stat.isFile() || stat.size > 3 * 1024 * 1024) continue;
    content = fs.readFileSync(relPath, "utf8");
  } catch {
    continue;
  }

  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      let m;
      while ((m = p.re.exec(line)) !== null) {
        violations.push({
          file: relPath,
          line: i + 1,
          rule: p.name,
          masked: mask(m[0]),
        });
      }
    }
  }
}

if (violations.length > 0) {
  console.error("\n[SECRET GUARD] 커밋이 차단되었습니다! 아래 파일에 API 키 또는 시크릿이 감지되었습니다:");
  for (const v of violations) {
    console.error(`  - ${v.file}:${v.line} [${v.rule}] => ${v.masked}`);
  }
  console.error("\n시크릿을 코드에서 제거하고 Cloudflare Worker / Supabase Secrets로 이동한 뒤 다시 커밋하세요.\n");
  process.exit(1);
}

console.log(`[SECRET GUARD] 통과 (${files.length}개 파일 검사, 유출 0건)`);
process.exit(0);
