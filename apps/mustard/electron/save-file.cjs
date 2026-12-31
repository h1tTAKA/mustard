// 내보내기 저장(#1533) — 저장 창을 띄우고 실제로 써진 뒤에 결과를 알려 줌. 어디에 쓸지는 사람이 창에서만 정함.
const { writeFile } = require("node:fs/promises");
const { basename } = require("node:path");
const MAX = 50_000_000;
let asking = false; // 저장 창은 한 번에 하나 — 단추를 여러 번 눌러도 창이 쌓이지 않게

// ask(제안 이름) → { canceled, filePath }. 결과: { ok: true } | { ok: false, canceled: true } | { ok: false, error }
async function saveText(o, ask) {
  if (typeof o?.text !== "string" || Buffer.byteLength(o.text) > MAX) return { ok: false, error: "too-large" };
  const name = basename(String(o.name ?? "").replace(/\\/g, "/")).replace(/[\u0000-\u001f:*?"<>|]/g, "").replace(/^\.+$/, "").slice(0, 200) || "export.txt";
  if (asking) return { ok: false, canceled: true };
  asking = true;
  try {
    const r = await ask(name);
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    await writeFile(r.filePath, o.text, "utf8");
    return { ok: true };
  } catch (e) { return { ok: false, error: String(e?.code ?? e?.message ?? e) }; }
  finally { asking = false; }
}
module.exports = { saveText };
