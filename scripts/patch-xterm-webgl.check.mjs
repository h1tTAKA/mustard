// node scripts/patch-xterm-webgl.check.mjs
import assert from "node:assert";
import { patch } from "./patch-xterm-webgl.mjs";
const src = 'a=`${D} ${S} ${this._config.fontSize*this._config.devicePixelRatio}px ${this._config.fontFamily}`;b=`${i?"italic":""} ${o} ${e.options.fontSize*x.dpr}px ${e.options.fontFamily}`';
const out = patch(src);
assert.strictEqual(out.split("fontFamily}`.trim()").length - 1, 2);
assert.strictEqual(patch(out), out, "두 번 돌려도 같음");
assert.strictEqual(patch("nothing here"), null);
// 실제 설치된 addon에도 고칠 자리(또는 이미 고친 자리)가 있어야 함 — 손으로 쓴 예시만으론 버전이 바뀐 걸 못 봄(리뷰)
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
const real = fileURLToPath(new URL("../node_modules/@xterm/addon-webgl/lib/addon-webgl.mjs", import.meta.url));
if (existsSync(real)) assert.ok(patch(readFileSync(real, "utf8")) !== null, "설치된 addon-webgl에 글꼴 템플릿이 없음 — 버전 확인");
console.log("patch-xterm-webgl ok");
