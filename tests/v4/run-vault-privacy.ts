import assert from "node:assert/strict";
import { classifyVaultPrivacy } from "../../src/governance/vault-privacy.ts";

const groups = {
  normal: [
    "title: Plain\ntags:\n  - notes", "sensitivity: public", "x-aegispi-sensitivity: normal",
    "sensitive: false\nlocal-only: false", "x-aegispi-local-only: 'false'", 'title: "Example #1" # note',
    'tags: ["local", "only"]', 'aliases: [one, two]', "date: 2026-12-13",
  ],
  private: [
    "sensitivity: private", "  'x-aegispi-sensitivity': \"private\" # property",
    "sensitive: true", "tags: sensitive", "tags: ['#sensitive', sample]", "tags:\n  - sensitive",
  ],
  "local-only": [
    "local-only: true", "x-aegispi-local-only: true", "sensitivity: local-only",
    'x-aegispi-sensitivity: "local-only"', "tags: local-only", "tags: '#local-only'",
    "tags: [one, local-only]", "tags:\n  - other\n  - '#local-only'", "tags: #local-only",
    "sensitivity: public\n  x-aegispi-local-only: true", "local-only: false\nlocal-only: true",
    "sensitive: true\nx-aegispi-sensitivity: local-only",
  ],
  unknown: [
    "sensitivity: maybe", "sensitive: 0", "local-only: off", "x-aegispi-local-only:",
    "sensitivity: normal\nx-aegispi-sensitivity: private", "title: a\ntitle: a",
    "sensitive: true\n'SENSITIVE': true", "tags: [foo", "tags: *other", "<<: *defaults",
    "x: &alias private", 'title: "open', 'other:\n  nested: true', "tags:\n  - [nested]",
    '"sensiti\\u0076e": true', "title: |", "sensitive: [false]", 'sensitivity: "pri\\u0076ate"',
  ],
};
let checked = 0;
for (const [expected, properties] of Object.entries(groups)) {
  for (const value of properties) {
    for (const newline of ["\n", "\r\n"]) {
      const input = "\uFEFF--- # properties\n" + value + "\n---\n# Example\n";
      assert.equal(classifyVaultPrivacy(input.replaceAll("\n", newline)), expected, value);
      checked++;
    }
  }
}
assert.equal(classifyVaultPrivacy("---\ntitle: incomplete\n"), "unknown");
assert.equal(classifyVaultPrivacy("# Text\nlocal-only: true"), "normal");
assert.equal(classifyVaultPrivacy("~~~yaml\n---\nsensitive: true\n---\n~~~"), "normal");
assert.equal(classifyVaultPrivacy("---\ntitle: " + "x".repeat(8000) + "\ntags: local-only\n---"), "local-only");
console.log(JSON.stringify({ id: "K05-properties", checked: checked + 4 }));
