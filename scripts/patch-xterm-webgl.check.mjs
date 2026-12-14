// node scripts/patch-xterm-webgl.check.mjs
import assert from "node:assert";
import { patch } from "./patch-xterm-webgl.mjs";
const src = 'a=`${D} ${S} ${this._config.fontSize*this._config.devicePixelRatio}px ${this._config.fontFamily}`;b=`${i?"italic":""} ${o} ${e.options.fontSize*x.dpr}px ${e.options.fontFamily}`';
const out = patch(src);
assert.strictEqual(out.split("fontFamily}`.trim()").length - 1, 2);
assert.strictEqual(patch(out), out, "두 번 돌려도 같음");
assert.strictEqual(patch("nothing here"), null);
console.log("patch-xterm-webgl ok");
