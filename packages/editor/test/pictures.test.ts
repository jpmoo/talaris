import assert from "node:assert/strict";
import { test } from "node:test";
import { asPlaced, picturesOn } from "../src/pictures.ts";

test("a picture is drawn only where it is alone on its line", () => {
  const one = "[roof (2).jpg](talaris-file:Files/roof%20%282%29.jpg)";
  assert.deepEqual(picturesOn(one).map((p) => [p.name, p.path]), [["roof (2).jpg", "Files/roof (2).jpg"]]);
  assert.equal(picturesOn(`  ${one} ${one} `).length, 2);
  assert.equal(picturesOn(`See ${one}`).length, 0);
  assert.equal(picturesOn(`- ${one}`).length, 0);
  assert.equal(picturesOn("[a.pdf](talaris-file:Files/a.pdf)").length, 0);
  assert.equal(picturesOn(`${one} [a.pdf](talaris-file:Files/a.pdf)`).length, 0);
  assert.equal(picturesOn("[a.png](https://x.org/a.png)").length, 0);
  assert.equal(picturesOn("![](talaris-file:@prj_1/Files/a.PNG)")[0]?.path, "@prj_1/Files/a.PNG");
});

test("pictures put in take a line of their own; other files go among the words", () => {
  assert.equal(asPlaced("Seen today", ["[a]"], true), "\n[a]\n");
  assert.equal(asPlaced("", ["[a]", "[b]"], true), "[a]\n[b]\n");
  assert.equal(asPlaced("Seen ", ["[a]", "[b]"], false), "[a] [b] ");
});
