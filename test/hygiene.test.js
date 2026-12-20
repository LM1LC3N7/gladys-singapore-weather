// -----------------------------------------------------------------------------
// The texts of the repository and the versions: what the store and the users
// read must be clean UTF-8, never claim an encryption, and the four version
// fields must agree without being written into a test or the code.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { USER_AGENT } from '../src/constants.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKIP = new Set(['node_modules', '.git']);
const TEXT = /\.(js|mjs|json|md|yml|yaml)$|^(Dockerfile|LICENSE|\.\w+ignore)$/;

function textFiles(dir = ROOT) {
  const files = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...textFiles(path));
    else if (TEXT.test(name)) files.push(path);
  }
  return files;
}

// Built from strings: the characters stay out of the source, and out of the
// lint rules about them.
const MOJIBAKE = new RegExp('\u00c3[\u0080-\u00bf]|\u00e2\u20ac|\u00c2[\u00a0-\u00bf]|\ufffd');
const CONTROL_CODES = [...Array(32).keys(), 127].filter((code) => ![9, 10, 13].includes(code));
const hasControl = (text) => [...text].some((char) => CONTROL_CODES.includes(char.charCodeAt(0)));

const manifest = JSON.parse(readFileSync(join(ROOT, 'gladys-assistant-integration.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'));

test('every text file is UTF-8 without BOM, mojibake nor control bytes', () => {
  const files = textFiles();
  assert.ok(files.length > 20);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const file of files) {
    const name = relative(ROOT, file);
    const bytes = readFileSync(file);
    const text = decoder.decode(bytes);
    assert.ok(!(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf), `${name}: BOM`);
    assert.doesNotMatch(text, MOJIBAKE, `${name}: mojibake`);
    assert.ok(!hasControl(text), `${name}: control byte`);
  }
});

test('no text claims an encryption the integration does not do', () => {
  const pattern = /\bchiffr|\bencrypt|\bcrypté/i;
  for (const file of textFiles()) {
    const name = relative(ROOT, file);
    if (name === 'LICENSE' || name.startsWith('test/')) continue;
    assert.doesNotMatch(readFileSync(file, 'utf8'), pattern, name);
  }
});

test('the four versions agree, as semver, and are read rather than written', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(manifest.docker_image, `ghcr.io/lm1lc3n7/${pkg.name}:${pkg.version}`);
  // The User-Agent follows package.json, never a version written in src/.
  assert.equal(USER_AGENT, `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`);
  for (const file of textFiles(join(ROOT, 'src'))) {
    assert.ok(!readFileSync(file, 'utf8').includes(`'${pkg.version}'`), relative(ROOT, file));
  }
});

test('the manifest: name of 30 characters at most, no secret default, no gladys_ key', () => {
  assert.ok(manifest.name.length <= 30, manifest.name);
  assert.match(manifest.gladys_version, /^>=5\.3\.\d+$/);
  for (const field of manifest.config_schema) {
    assert.ok(!field.key.startsWith('gladys_'), field.key);
    if (field.secret || field.type === 'password') {
      assert.equal(field.default, undefined, `${field.key} has a default`);
    }
  }
});

test('no published supported_options: a weather integration has no device', () => {
  // The core rules on supported_options (label string, unique values...)
  // apply to device features; the store refuses devices on a weather type.
  assert.equal(manifest.type, 'weather');
  for (const file of textFiles(join(ROOT, 'src'))) {
    assert.ok(!readFileSync(file, 'utf8').includes('supported_options'), relative(ROOT, file));
  }
});
