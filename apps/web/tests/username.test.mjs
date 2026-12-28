import assert from "node:assert/strict";
import test from "node:test";
import { normalizeUsername, usernameAccountIdentifier } from "../src/lib/username.ts";

test("usernames share one case-insensitive identity without using a real email", () => {
  assert.equal(normalizeUsername("  Alan_123  "), "alan_123");
  assert.equal(usernameAccountIdentifier(normalizeUsername("Alan_123")), "alan_123@users.courtside.invalid");
  for (const value of [null, undefined, {}, "", "ab", "x".repeat(31), "two words", "a@b.com", "a/b", "Đorđe"]) {
    assert.equal(normalizeUsername(value), null);
  }
  assert.equal(normalizeUsername("x".repeat(30)), "x".repeat(30));
});
