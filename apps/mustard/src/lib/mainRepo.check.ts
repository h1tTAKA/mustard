import assert from "node:assert";
import { placeOf } from "./mainRepo.ts";
assert.deepStrictEqual(placeOf("/r/app", ["/r/app", "/r/app-wt"]), { path: "/r/app" });
assert.deepStrictEqual(placeOf("/r/app-wt/", ["/r/app", "/r/app-wt"]), { path: "/r/app", wt: "/r/app-wt" });
assert.deepStrictEqual(placeOf("/r/app/packages/a", ["/r/app"]), { path: "/r/app/packages/a" }, "하위 폴더는 그대로");
assert.deepStrictEqual(placeOf("/r/plain", []), { path: "/r/plain" }, "git 아님");
console.log("mainRepo OK");
