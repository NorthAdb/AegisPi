// Parsing only. Never evaluate formulas, markup, external references or code.
export function delimited(text:string,separator:string) {
  const rows:string[][]=[];
  let row:string[]=[],cell="",quoted=false,closed=false,cells=0;
  function push() {
    row.push(cell);cell="";closed=false;
    return ++cells<=6000 && row.length<=100;
  }
  for (let i=0;i<text.length;i++) {
    const c=text[i]!;
    if (quoted) {
      if (c!=='"') cell+=c;
      else if (text[i+1]==='"') {cell+='"';i++}
      else {quoted=false;closed=true}
    } else if (c===separator) {if (!push()) return}
    else if (c==="\n" || c==="\r") {
      if (!push() || rows.length>=1000) return;
      rows.push(row);row=[];
      if (c==="\r" && text[i+1]==="\n") i++;
    } else if (closed) return;
    else if (c==='"') {
      if (cell) return;
      quoted=true;
    } else cell+=c;
  }
  if (quoted) return;
  if (row.length || cell || closed) {
    if (!push() || rows.length>=1000) return;
    rows.push(row);
  }
  return rows;
}

export function lineChanges(left:string,right:string) {
  const a=left.split("\n"),b=right.split("\n");
  if (a.length+b.length>4000 || a.length*b.length>500000) return;
  const width=b.length+1;
  const size=new Uint16Array((a.length+1)*width);
  for (let i=a.length-1;i>=0;i--) for(let j=b.length-1;j>=0;j--) {
    const n=i*width+j;
    size[n]=a[i]===b[j] ? 1+size[n+width+1]! : Math.max(size[n+width]!,size[n+1]!);
  }
  const out:string[]=[];
  let i=0,j=0;
  while(i<a.length || j<b.length) {
    const n=i*width+j;
    if (i<a.length && j<b.length && a[i]===b[j]) {out.push("  "+a[i++]);j++}
    else if (i<a.length && (j===b.length || size[n+width]!>=size[n+1]!)) out.push("- "+a[i++]);
    else out.push("+ "+b[j++]);
  }
  return out.join("\n");
}
