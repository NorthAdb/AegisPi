import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {inspect} from "../../src/runtime/foreground/files.ts";
import {removeTestScratch} from "../support/scratch.ts";

// A preflight version check does not reserve a name or exclude other writers.
// The simulated confirmation deliberately has no corresponding commit API.
for (const operation of ["undo","save"]) {
  for (const interference of ["edit","replace","link","restore"]) {
    const root=realpathSync.native(mkdtempSync(join(tmpdir(),"write-review-")));
    const file=join(root,"one.txt");
    const content="\ufeff中文\r\nsecond\n";
    writeFileSync(file,content);
    const before=inspect(root,"one.txt",false);
    const other=spawnSync(process.execPath,["-e",`
      const fs=require("node:fs"),mode=process.argv[1];
      const path="one.txt",previous=fs.readFileSync(path);
      if (mode==="replace") {
        fs.renameSync(path,"retained.txt");
        fs.writeFileSync(path,previous);
      } else if (mode==="link") fs.linkSync(path,"link.txt");
      else {
        fs.writeFileSync(path,"later edit");
        if (mode==="restore") fs.writeFileSync(path,previous);
      }
    `,interference],{cwd:root,env:{},windowsHide:true,timeout:10000});
    assert.equal(other.status,0);
    if (interference==="link") assert.throws(()=>inspect(root,"one.txt",false));
    else {
      const after=inspect(root,"one.txt",false);
      assert.notEqual(after.version,before.version);
      if (interference==="replace") assert.notEqual(after.entity,before.entity);
    }
    assert.equal(readFileSync(file,"utf8"),interference==="edit"?"later edit":content);
    console.log(operation,interference,"independent writer admitted after preflight, writeback disabled");
    removeTestScratch(root,"write-review-");
  }
}
