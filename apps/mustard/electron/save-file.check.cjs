// 내보내기 저장 점검 — 취소·실패를 성공으로 알리지 않는지
const assert = require("node:assert");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { saveText } = require("./save-file.cjs");
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "save-")), to = (p) => async () => ({ canceled: false, filePath: p });
  try {
    const f = path.join(dir, "한글.json"); let asked;
    assert.deepStrictEqual(await saveText({ name: "../../x/설정.json", text: "값" }, async (n) => { asked = n; return { canceled: false, filePath: f }; }), { ok: true });
    assert.strictEqual(asked, "설정.json", "이름만 제안(경로 X)"); assert.strictEqual(fs.readFileSync(f, "utf8"), "값");
    assert.deepStrictEqual(await saveText({ name: "a", text: "b" }, async () => ({ canceled: true, filePath: "" })), { ok: false, canceled: true });
    assert.deepStrictEqual(await saveText({ name: "a", text: "b" }, to(path.join(dir, "없는폴더", "a"))), { ok: false, error: "ENOENT" });
    let n = 0; assert.strictEqual((await saveText({ name: "a", text: 1 }, async () => { n++; })).ok, false); assert.strictEqual(n, 0, "글이 아니면 창도 안 띄움");
    for (const [name, want] of [["..", "export.txt"], ['a*?"<>|b.json', "ab.json"], ["C:\\x\\y.json", "y.json"]]) { let got; await saveText({ name, text: "" }, async (x) => { got = x; return { canceled: true }; }); assert.strictEqual(got, want); }
    let close, asks = 0; const first = saveText({ name: "a", text: "b" }, () => { asks++; return new Promise((r) => { close = r; }); });
    assert.deepStrictEqual(await saveText({ name: "a", text: "b" }, async () => { asks++; return { canceled: true }; }), { ok: false, canceled: true }); assert.strictEqual(asks, 1, "창이 떠 있으면 또 안 띄움");
    close({ canceled: false, filePath: f }); assert.deepStrictEqual(await first, { ok: true });
    assert.deepStrictEqual(await saveText({ name: "a", text: "c" }, to(f)), { ok: true }, "닫힌 뒤에는 다시 됨");
    console.log("save-file ok");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
