import test from "node:test";
import assert from "node:assert/strict";
import {
  anchorScrollTop,
  sectionAtPosition,
} from "../frontend/src/reading-position.ts";

test("anchor placement respects the toolbar and clamps to the real page bounds", () => {
  assert.equal(anchorScrollTop(450, 2000, 145, 9000), 2305);
  assert.equal(anchorScrollTop(20, 0, 110, 9000), 0);
  assert.equal(anchorScrollTop(500, 6000, 110, 6219), 6219);
});

test("the final visible section remains active when the page cannot scroll further", () => {
  const headings = [
    { id: "eleven", top: -250 },
    { id: "twelve", top: 289 },
  ];
  assert.equal(sectionAtPosition(headings, 110, 6219, 6219, 1000), "twelve");
  assert.equal(sectionAtPosition(headings, 110, 6000, 6219, 1000), "eleven");
});

test("fast scrolling uses the current geometry even when every heading skips the viewport", () => {
  const headings = [
    { id: "one", top: -3500 },
    { id: "two", top: -1900 },
    { id: "three", top: -150 },
    { id: "four", top: 620 },
  ];
  assert.equal(sectionAtPosition(headings, 110, 4000, 9000, 1000), "three");
});

test("subpixel section boundaries and short articles keep a stable current heading", () => {
  const headings = [
    { id: "one", top: -100 },
    { id: "two", top: 145.08 },
  ];
  assert.equal(sectionAtPosition(headings, 145, 1000, 9000, 844), "two");
  assert.equal(sectionAtPosition(headings, 110, 0, 0, 844), "one");
  assert.equal(sectionAtPosition([], 110, 0, 0, 844), "");
});
