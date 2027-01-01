import { useState } from "react";
import { reqJson } from "../client/request";

type Readiness={
  ok:boolean;build:string;version:string;instance:string;directory:string;pair:boolean;
  probe?:{at:number;status:string|null;settled:number};snapshotAt?:number|null;
  desktop?:string;active:boolean;grants:string[];model:boolean;
};
export function ReadinessPanel(){
  const [value,setValue]=useState<Readiness>();
  const [text,setText]=useState("");
  const [checking,setChecking]=useState(false);
  async function check(){
    setChecking(true);setText("");setValue(undefined);
    try {
      const {data}=await reqJson<Readiness>("/api/operator-settings/readiness",{method:"POST",cache:"no-store",signal:AbortSignal.timeout(10000)});
      if (!data.ok) throw Error();
      setValue(data);
    } catch {setText("准备状态暂时无法核对，请检查实例和登录状态。")}
    finally {setChecking(false)}
  }
  async function remove(){
    if (!window.confirm("移除已登记的浏览器并终止桌面会话？下次双击需要重新登记。")) return;
    try {
      const result=await reqJson<{ok:boolean}>("/api/auth/desktop/remove",{method:"POST"});
      if(!result.data.ok) throw Error();
      location.reload();
    } catch {setText("移除结果未知，请核实本机状态。")}
  }
  return <details data-readiness className="mb-3 rounded-xl border border-line bg-canvas p-3 text-xs">
    <summary className="cursor-pointer font-semibold">本机准备检查与浏览器登记</summary>
    <button type="button" className="my-2 underline" disabled={checking} onClick={()=>void check()}>只读检查（不调用模型）</button>
    {text && <p role="alert">{text}</p>}
    {value && <div role="status" className="space-y-2 break-all">
      <p>版本 {value.version} · 构建 {value.build.slice(0,12)} · 运行代 {value.instance.slice(0,12)}</p>
      <p>当前数据目录 {value.directory} · 启动配对检查{value.pair?"通过":"未确认"} · {value.active?"可接收提交":"暂不可接收提交"}</p>
      <p>{value.model?"已配置模型":"请先配置模型"}。测试连接需要额外预算。</p>
      <p>本实例最近连接测试 {value.probe ? new Date(value.probe.at).toLocaleString()+" · "+
        (value.probe.status==="DONE" && value.probe.settled===1 ? "完成且已结算" :
          value.probe.status==="FAILED" ? "失败" : value.probe.status==="ABORTED" ? "已停止" : "结果待核实") :
        "无可核实记录"}。历史结果不能证明当前配置可用。可在模型设置中单独测试。</p>
      <p>未撤销且未过期的选择记录 {value.grants.join("、") || "无"}。本次实际权限请在对话内核实。</p>
      <p>离线备份 · 当前实例无法核对外部副本。使用本构建的 <code>--verify-paired-backup</code> 加备份目录核验。</p>
      <p>恢复演练 · {value.snapshotAt ? "发现受限快照记录 "+new Date(value.snapshotAt).toLocaleString() : "无可核实记录"}。请在空目录按安装指南核对同构建恢复，快照记录不能证明已完成演练。</p>
      <p>桌面登记 {value.desktop==="paired"?"已登记":value.desktop==="locked"?"已锁定":value.desktop==="removed"?"已移除":value.desktop?"未登记":"当前入口不支持"}</p>
      {["paired","locked"].includes(value.desktop ?? "") && <button type="button" className="underline" onClick={()=>void remove()}>移除登记并关闭桌面会话</button>}
    </div>}
  </details>
}
