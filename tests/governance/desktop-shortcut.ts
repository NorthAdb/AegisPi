import assert from "node:assert/strict";
import { spawn,spawnSync } from "node:child_process";
import { existsSync,mkdtempSync,readFileSync,statSync,realpathSync } from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTestScratch } from "../support/scratch.ts";

const root=realpathSync.native(mkdtempSync(join(tmpdir(),"aegis-shortcut-")));
const data=join(root,process.platform==="win32"?"新 实例 한글 🧪 "+ "long-".repeat(12):"新 实例");
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^AEGISPI_/i.test(key)));
const run=(file:string,args:string[])=>spawnSync(file,args,{encoding:"utf8",timeout:120000,windowsHide:true,env});
const init=run(process.execPath,["src/index.ts","--data-dir",data,"--initialize-only"]);
assert.equal(init.status,0,init.stderr);
let received=0;
const blocker=createServer(socket=>{socket.on('data',data=>{received+=data.length});socket.on('error',()=>{});socket.end()});
blocker.listen(0,"127.0.0.1");
await once(blocker,"listening");
try {
  const address=blocker.address();
  assert(address && typeof address!=="string");
  const port=String(address.port);
  const create=()=>run(process.execPath,["scripts/create-desktop.ts",data,root,port]);
  const first=create();
  assert.equal(first.status,0,first.stderr);
  const win=process.platform==="win32";
  const shortcut=join(root,win?"AegisPi.lnk":"AegisPi.desktop");
  const before=readFileSync(shortcut);
  assert.notEqual(create().status,0);
  assert.deepEqual(readFileSync(shortcut),before);
  if (win) {
    env["AEGIS_SHORTCUT_TEST"]=shortcut;
    const verify=run(join(process.env["SystemRoot"]!,"System32/WindowsPowerShell/v1.0/powershell.exe"),
      ["-NoProfile","-NonInteractive","-Command",`
        $ErrorActionPreference="Stop"
        $shell=New-Object -ComObject Shell.Application
        $item=$shell.NameSpace([IO.Path]::GetDirectoryName($env:AEGIS_SHORTCUT_TEST)).ParseName("AegisPi.lnk")
        $link=$item.GetLink
        [Console]::OutputEncoding=[Text.Encoding]::UTF8
        ConvertTo-Json -Compress -InputObject @($link.Path,$item.ExtendedProperty('System.Link.Arguments'),$link.WorkingDirectory)
      `]);
    assert.equal(verify.status,0);
    const [target,args,cwd]=JSON.parse(verify.stdout.replace(/^\uFEFF/,""));
    assert.equal(realpathSync.native(target),realpathSync.native(join(process.env["SystemRoot"]!,"System32/WindowsPowerShell/v1.0/powershell.exe")));
    assert.equal(realpathSync.native(cwd),realpathSync.native(process.cwd()));
    assert.equal(args,'-NoProfile -WindowStyle Hidden -File "'+join(process.cwd(),"scripts/manage-local.ps1")+
      '" -Action desktop -NodeExe "'+process.execPath+'" -DataDir "'+data+'" -Port '+port);
    assert(args.length>259 && before.includes(Buffer.from(args,"utf16le")));
    if (process.argv.includes("--occupied")) {
      const child=spawn(target,["-NoProfile","-NonInteractive","-Command",[
        "$ErrorActionPreference='Stop'",
        "Add-Type -AssemblyName UIAutomationClient",
        "$launch=Start-Process -FilePath $env:AEGIS_SHORTCUT_TEST -WindowStyle Hidden -PassThru",
        "$visible=$false",
        `while (!$launch.WaitForExit(100)) {
          $launch.Refresh()
          if ($launch.MainWindowTitle -eq 'AegisPi - ${port}') {
            $dialog=[Windows.Automation.AutomationElement]::FromHandle($launch.MainWindowHandle)
            $items=$dialog.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition)
            $visible=($items | ForEach-Object {$_.Current.Name}) -contains '本机端口 ${port} 被占用或无法绑定。请稍后再双击，或为同一实例在空目录中用可用端口重新创建快捷方式。不要在陌生页面输入口令。'
            [void]$launch.CloseMainWindow()
            break
          }
        }`,
        "$launch.WaitForExit()",
        "if (!$visible) {exit 3}",
        "if ($null -eq $launch.ExitCode -or $launch.ExitCode -eq 0) {exit 2}",
        "exit 0"
      ].join(";")],{env,windowsHide:true,stdio:"ignore",timeout:120000});
      const [code]=await once(child,"exit");
      console.log({code,received});
      assert.equal(received,0);
      assert.equal(code,0,"expected visible desktop failure and nonzero launch exit");
      assert(!existsSync(join(data,"managed-host.json")));
      console.log("PASS shell shortcut invocation, occupied port, no data to substitute");
    }
  } else {
    assert.equal(statSync(shortcut).mode & 0o777,0o700);
    assert(before.toString().includes('AEGISPI_DATA_DIR='+data+'" AEGISPI_PORT='+port+' /bin/bash "'));
  }
  console.log("PASS native shortcut, exact isolated target, collision does not overwrite");
} finally {blocker.close()}
removeTestScratch(root,"aegis-shortcut-");
