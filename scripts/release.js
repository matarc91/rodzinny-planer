/* global process */
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const PKG_PATH = path.join(ROOT, 'package.json');
const CONSTANTS_PATH = path.join(ROOT, 'src/utils/constants.js');
const GRADLE_PATH = path.join(ROOT, 'android/app/build.gradle');
const CHANGELOG_PATH = path.join(ROOT, 'CHANGELOG.md');

function parseSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) {
    throw new Error(`Nieprawidłowy format wersji SemVer: "${version}". Oczekiwano X.Y.Z.`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function toVersionCode(version) {
  const { major, minor, patch } = parseSemver(version);
  return major * 10000 + minor * 100 + patch;
}

function bumpVersion(current, arg) {
  if (!arg || arg === 'sync') return current;
  const { major, minor, patch } = parseSemver(current);
  if (arg === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (arg === 'minor') return `${major}.${minor + 1}.0`;
  if (arg === 'major') return `${major + 1}.0.0`;
  parseSemver(arg);
  return arg.trim();
}

function syncFiles(version) {
  const versionCode = toVersionCode(version);

  // 1. package.json
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
  if (pkg.version !== version) {
    pkg.version = version;
    fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
    console.log(`✓ package.json -> ${version}`);
  }

  // 2. src/utils/constants.js
  if (fs.existsSync(CONSTANTS_PATH)) {
    let constants = fs.readFileSync(CONSTANTS_PATH, 'utf8');
    const updatedConstants = constants.replace(
      /export const APP_VERSION = ['"][^'"]+['"];/,
      `export const APP_VERSION = 'v${version}';`
    );
    if (updatedConstants !== constants) {
      fs.writeFileSync(CONSTANTS_PATH, updatedConstants, 'utf8');
      console.log(`✓ src/utils/constants.js -> v${version}`);
    }
  }

  // 3. android/app/build.gradle
  if (fs.existsSync(GRADLE_PATH)) {
    let gradle = fs.readFileSync(GRADLE_PATH, 'utf8');
    const updatedGradle = gradle
      .replace(/versionCode\s+\d+/, `versionCode ${versionCode}`)
      .replace(/versionName\s+"[^"]+"/, `versionName "${version}"`);
    if (updatedGradle !== gradle) {
      fs.writeFileSync(GRADLE_PATH, updatedGradle, 'utf8');
      console.log(`✓ android/app/build.gradle -> versionName "${version}", versionCode ${versionCode}`);
    }
  }
}

function updateChangelog(version) {
  if (!fs.existsSync(CHANGELOG_PATH)) return;
  const today = new Date().toISOString().slice(0, 10);
  let content = fs.readFileSync(CHANGELOG_PATH, 'utf8');

  if (content.includes(`## [${version}]`)) {
    console.log(`ℹ CHANGELOG.md zawiera już sekcję [${version}] – pomijam tworzenie nowej.`);
    return;
  }

  const unreleasedHeader = '## [Unreleased]';
  const idx = content.indexOf(unreleasedHeader);
  if (idx === -1) {
    console.warn('⚠ Nie znaleziono sekcji "## [Unreleased]" w CHANGELOG.md.');
    return;
  }

  const freshUnreleased = [
    '## [Unreleased]',
    '',
    '### Dodano',
    '- *(Miejsce na kolejne kolejkowane funkcje)*',
    '',
    '### Zmieniono',
    '- *(Miejsce na kolejne kolejkowane modyfikacje)*',
    '',
    '### Naprawiono',
    '- *(Miejsce na kolejne kolejkowane poprawki)*',
    '',
    '---',
    '',
    `## [${version}] - ${today}`,
  ].join('\n');

  content = content.replace(unreleasedHeader, freshUnreleased);
  // Usuń podwójny separator --- jeśli był na końcu sekcji Unreleased
  content = content.replace(/\n---\s*\n\n---\n/g, '\n---\n');
  fs.writeFileSync(CHANGELOG_PATH, content, 'utf8');
  console.log(`✓ CHANGELOG.md -> utworzono sekcję [${version}] - ${today}`);
}

const arg = process.argv[2] || 'sync';
const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
const nextVersion = bumpVersion(pkg.version, arg);

syncFiles(nextVersion);
if (arg !== 'sync') {
  updateChangelog(nextVersion);
}

console.log(`\nGotowe! Aktualna wersja: ${nextVersion} (Android versionCode: ${toVersionCode(nextVersion)})`);
