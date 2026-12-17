// M3 audit observation: two identically titled, independently authorized
// inputs must remain distinguishable through selection, review and submission.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { eventually, triage } from "../fakes/cognitive-fixture.ts";
import { browserCase, model } from "./browser-fixture.ts";

const title = "墨松 4.2 项目兼容结论";
const headline = "墨松项目验证记录";
const notes = ["仅支持 Linux x64。", "需在 Windows arm64 复验。"];
const paths = ["wiki/topics/compat-linux.md", "wiki/topics/compat-windows.md"];
type Row = { id: string; title: string; rawPath: string; preview: string; status: string };
type Ax = { role?: { value?: string }; name?: { value?: string } };
type Task = { itemIds: string[]; pages: string[]; extraPages: string[]; urls: string[] };
let materialChecks = 0;
await browserCase({ pages: {} }, async ({ ui, fake, vault, fixture }) => {
  const { cdp, see, text, act, click, api } = ui;
  await fake.queue({ scripts: notes.map(note => model({ ...triage("skim"), takeaways: [note] })) });
  const captured = await api<{ items: Array<{ id: string }> }>("/cognitive/capture-batch", {
    text: notes.map(note => title + "\n" + note).join("\n\n"), mode: "batch",
  });
  assert.equal(new Set(captured.items.map(item => item.id)).size, 2);
  const archive = await eventually(async () => {
    const { items } = await api<{ items: Row[] }>("/cognitive/items?view=all&limit=20&offset=0");
    assert.ok(!items.some(row => row.status === "FAILED"));
    return items.length === 2 && items.every(row => row.status === "READY") && items;
  });
  assert.ok(archive.every(item => item.title === title && item.rawPath.startsWith("raw/")));
  assert.equal(new Set(archive.map(item => item.rawPath)).size, 2);
  for (const [i, file] of paths.entries()) {
    const row = archive.find(item => item.id === captured.items[i]!.id);
    assert.ok(row?.preview.includes(notes[i]!));
    writeFileSync(join(vault, file), "# " + headline + "\n" + notes[i] + "\n");
  }
  await cdp.send("Accessibility.enable");
  const names = async (prefix: string) => {
    await ui.paint();
    const { nodes } = await cdp.send<{ nodes: Ax[] }>("Accessibility.getFullAXTree");
    return nodes.filter(n => n.role?.value === "button" && n.name?.value?.startsWith(prefix + " "))
      .map(n => n.name!.value!);
  };
  const db = fixture.host.govDb;
  const count = () => Number(db.prepare("SELECT count(*) AS n FROM research_tasks").get()?.n);
  for (const mode of ["item", "page", "extra"] as const) {
    const item = mode === "item", extra = mode === "extra";
    const options = item ? archive.map(row => row.rawPath) : paths;
    const label = item ? title : headline;
    for (const [i, path] of options.entries()) {
      console.log("Follow same-title " + mode + "/" + i);
      await ui.viewport(1280);
      await click("[data-nav-view=chat]");
      await act("blank-research");
      await cdp.waitFor("document.activeElement.matches('[data-research-question]')");
      await cdp.send("Input.insertText", { text: "请核对这份材料所述的兼容性。" });
      await ui.viewport(i ? 390 : 1280);
      await cdp.evalJs("window.aegisTheme.set(" + JSON.stringify(i ? "dark" : "light") + ")");
      await act(item ? "pick-research-item" : "pick-research-page");
      await see(".research-options > div:nth-child(2) button");
      const visible = await cdp.evalJs<string[]>(
        "Array.from(document.querySelectorAll('.research-options > div'),el=>el.innerText)");
      const accessible = await names(extra ? "允许补查" : "选用");
      for (const group of [visible, accessible]) {
        const rows = group.filter(row => row.includes(label));
        assert.equal(new Set(rows).size, 2, "distinct " + mode + " labels required");
        for (const hint of options) assert.equal(rows.filter(row => row.includes(hint)).length, 1);
      }
      const operation = extra ? "allow-research-page" : "add-research-material";
      await click('[data-action=' + operation + '][aria-label*="' + path + '"]');
      const picked = await text("[data-materials] > .research-row");
      assert.ok(picked.includes(label) && picked.includes(path));
      assert.ok((await names("移除")).some(name => name.includes(label) && name.includes(path)));
      await act("review-research");
      await see("[data-research-review]");
      const selected = await text("[data-research-review] dl div:nth-child(" + (extra ? 2 : 1) + ") dd");
      assert.ok(selected.includes(path) && !selected.includes(options[1 - i]!));
      assert.equal(await cdp.evalJs("[...document.querySelectorAll('.research-dialog,.research-scroll,.research-summary')]" +
        ".every(el=>el.scrollWidth<=el.clientWidth)"), true);
      assert.equal(count(), materialChecks);
      await fake.queue({ scripts: [model({ tool: "finish", gap: true })] });
      await act("confirm-research");
      await see("[data-research-status=partial] [data-research-report]");
      assert.equal(count(), materialChecks + 1);
      const key = db.prepare("SELECT task_id AS taskId, revision FROM research_tasks ORDER BY created_at DESC LIMIT 1").get();
      assert.ok(key);
      const { task } = await api<{ task: Task }>("/research/detail", key);
      assert.deepEqual(task.itemIds, item ? [archive[i]!.id] : []);
      assert.deepEqual(task.pages, mode === "page" ? [path] : []);
      assert.deepEqual(task.extraPages, extra ? [path] : []);
      assert.deepEqual(task.urls, []);
      materialChecks++;
    }
  }
  assert.equal(materialChecks, 6);
  assert.equal((await fake.stats()).totalPhysicalRequests, 8);
});
console.log(JSON.stringify({ status: "PASS", materialChecks }));
