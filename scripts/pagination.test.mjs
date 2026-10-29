import test from "node:test";
import assert from "node:assert/strict";
import {
  clampPage,
  pageFromInput,
  pageNumbers,
} from "../frontend/src/page-range.ts";

test("page ranges retain direct first and last page access without growing with the archive", () => {
  assert.deepEqual(pageNumbers(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(pageNumbers(1, 50), [1, 2, 3, 4, 5, "after", 50]);
  assert.deepEqual(pageNumbers(25, 50), [1, "before", 24, 25, 26, "after", 50]);
  assert.deepEqual(pageNumbers(50, 50), [1, "before", 46, 47, 48, 49, 50]);
});

test("empty, single and out of range pages stay within the available results", () => {
  assert.deepEqual(pageNumbers(0, 0), [1]);
  assert.deepEqual(pageNumbers(100, 1), [1]);
  assert.equal(clampPage(-2, 5), 1);
  assert.equal(clampPage(10, 5), 5);
});

test("jump accepts whole page numbers, clamps bounds and rejects invalid input", () => {
  assert.equal(pageFromInput(" 12 ", 50), 12);
  assert.equal(pageFromInput("0", 50), 1);
  assert.equal(pageFromInput("999", 50), 50);
  for (const value of ["", " ", "abc", "1.5", "-3", "1e3", "9".repeat(40)]) {
    assert.equal(pageFromInput(value, 50), null);
  }
});
