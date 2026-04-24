import { useState, useEffect, useCallback } from "react";
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";

// ─── CONFIG ───────────────────────────────────────────────
const SHEET_ID = "16A_PHGQxwUpvTaCNt3DbF3VK_MoWoMwrhQMUUBHDVrM";
const TABS = { OD: "ondemand", QA: "QA" };
const BRANCHES = ["Bachupally", "Kompally", "Mantra Mall", "GVK One Mall"];
const BRANCH_COLORS = { "Bachupally":"#f59e0b", "Kompally":"#3b82f6", "Mantra Mall":"#10b981", "GVK One Mall":"#a855f7" };
const PIE_COLORS = ["#10b981","#f59e0b","#f97316","#ef4444"];

function normBranch(val) {
  const v = (val + "").toLowerCase();
  if (v.includes("bachupally")) return "Bachupally";
  if (v.includes("kompally"))   return "Kompally";
  if (v.includes("mantra"))     return "Mantra Mall";
  if (v.includes("gvk"))        return "GVK One Mall";
  return (val + "").trim();
}
function parseD(val) {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return isNaN(d) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
function inRange(d, s, e) { return d && d >= s && d <= e; }
function fmtINR(n) {
  n = Number(n) || 0;
  if (n >= 100000) return "₹" + (n / 100000).toFixed(2) + "L";
  return "₹" + n.toLocaleString("en-IN");
}
function pct(a, b) { return b ? (a / b * 100).toFixed(1) + "%" : "—"; }

async function fetchTab(tab) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(tab)}`;
  const res  = await fetch(url);
  const text = await res.text();
  const json = JSON.parse(text.substring(47).slice(0, -2));
  const cols = json.table.cols.map(c => (c.label || "").trim().replace(/\r?\n/g, " "));
  return json.table.rows.map(r => {
    const obj = {};
    cols.forEach((h, i) => { const cell = r.c[i]; obj[h] = cell ? (cell.v !== null ? cell.v : "") : ""; });
    return obj;
  });
}

// ─── DATA BUILDERS ────────────────────────────────────────
function buildOD(rows) {
  const today     = new Date();
  const reportDate= new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const curStart  = new Date(reportDate.getFullYear(), reportDate.getMonth(), 1);
  const prevEnd   = new Date(curStart.getTime() - 86400000);
  const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), 1);
  const MONTHS    = ["January","February","March","April","May","June","July","August","September","October","November","December"];

  rows.forEach(r => {
    r._created = parseD(r["Timestamp"]);
    r._closed  = parseD(r["Closed Date"]);
    r._cost    = Number(r["Cost"]) || 0;
    r._status  = (r["Ticket Status"] + "").trim().toLowerCase();
    r._branch  = normBranch(r["BRANCH"]);
  });

  const allClosed = rows.filter(r => r._status === "closed");
  const allOpen   = rows.filter(r => r._status !== "closed");
  const cm        = rows.filter(r => inRange(r._created, curStart, reportDate));
  const cmClosed  = cm.filter(r => r._status === "closed");
  const cmOpen    = cm.filter(r => r._status !== "closed");

  function avgDays(arr) {
    const c = arr.filter(r => r._status === "closed" && r._closed && r._created);
    if (!c.length) return 0;
    return parseFloat((c.reduce((s, r) => s + (r._closed - r._created) / 86400000, 0) / c.length).toFixed(2));
  }

  const branchRows = BRANCHES.map(b => {
    const bc  = cm.filter(r => r._branch === b);
    const bcc = bc.filter(r => r._status === "closed");
    const bco = bc.filter(r => r._status !== "closed");
    return { branch: b, total: bc.length, closed: bcc.length, open: bco.length,
             avgDays: avgDays(bc), cost: bcc.reduce((s, r) => s + r._cost, 0) };
  });

  const momMap = {};
  allClosed.forEach(r => {
    if (!r._created) return;
    const k = `${r._created.getFullYear()}-${String(r._created.getMonth()+1).padStart(2,"0")}`;
    if (!momMap[k]) momMap[k] = { tickets: 0, cost: 0 };
    momMap[k].tickets++; momMap[k].cost += r._cost;
  });
  const mom = Object.keys(momMap).sort().slice(-8).map(k => ({ ym: k, tickets: momMap[k].tickets, cost: momMap[k].cost, costL: parseFloat((momMap[k].cost/100000).toFixed(2)) }));

  return {
    allTotal: rows.length, allClosed: allClosed.length, allOpen: allOpen.length,
    allCost: allClosed.reduce((s, r) => s + r._cost, 0),
    cmTotal: cm.length, cmClosed: cmClosed.length, cmOpen: cmOpen.length,
    cmCost: cmClosed.reduce((s, r) => s + r._cost, 0),
    branchRows, mom,
    curLabel: MONTHS[reportDate.getMonth()] + " " + reportDate.getFullYear(),
    prevLabel: MONTHS[prevEnd.getMonth()] + " " + prevEnd.getFullYear(),
    reportDate, curStart, prevStart, prevEnd,
  };
}

function buildQA(rows, odDates) {
  rows.forEach(r => {
    r._date   = parseD(r["Inspection date"]);
    r._type   = (r["Inspection Type"] + "").trim().toUpperCase();
    r._result = (r["Final QA Input"]  + "").trim().toLowerCase();
    r._branch = normBranch(r["Yard"]);
  });
  rows = rows.filter(r => !r._type.includes("ON_DEMAND"));
  const RESULTS = ["green","yellow","orange","red"];

  function makeTable(sub) {
    const tRows = BRANCHES.map(b => {
      const bb  = sub.filter(r => r._branch === b);
      const row = { branch: b, total: bb.length };
      RESULTS.forEach(res => { row[res] = bb.filter(r => r._result === res).length; });
      row.redPct    = row.total ? parseFloat(((row.red/row.total)*100).toFixed(1)) : 0;
      row.actionPct = row.total ? parseFloat((((row.orange+row.red)/row.total)*100).toFixed(1)) : 0;
      row.redPctStr    = row.total ? row.redPct + "%" : "—";
      row.actionPctStr = row.total ? row.actionPct + "%" : "—";
      return row;
    });
    const tot = { branch: "TOTAL", total: 0 };
    RESULTS.forEach(res => { tot[res] = 0; });
    tRows.forEach(r => { tot.total += r.total; RESULTS.forEach(res => { tot[res] += r[res]; }); });
    tot.redPct    = tot.total ? parseFloat(((tot.red/tot.total)*100).toFixed(1)) : 0;
    tot.actionPct = tot.total ? parseFloat((((tot.orange+tot.red)/tot.total)*100).toFixed(1)) : 0;
    tot.redPctStr    = tot.total ? tot.redPct+"%" : "—";
    tot.actionPctStr = tot.total ? tot.actionPct+"%" : "—";
    tRows.push(tot);
    return tRows;
  }

  const result = {};
  ["FQI","FLI"].forEach(type => {
    const sub   = rows.filter(r => r._type === type);
    const cmSub = sub.filter(r => inRange(r._date, odDates.curStart, odDates.reportDate));
    const pmSub = sub.filter(r => inRange(r._date, odDates.prevStart, odDates.prevEnd));
    result[type] = { cm: makeTable(cmSub), pm: makeTable(pmSub) };
  });
  return result;
}

// ─── UI HELPERS ───────────────────────────────────────────
const C = { y:"#f59e0b", g:"#10b981", r:"#ef4444", b:"#3b82f6" };

function KPI({ num, label, sub, color }) {
  return (
    <div style={{ background:"var(--color-background-secondary)", border:"1px solid var(--color-border-tertiary)",
      borderRadius:6, padding:"12px 14px", position:"relative", overflow:"hidden" }}>
      <div style={{ position:"absolute", top:0, left:0, width:3, height:"100%", background:C[color] }} />
      <div style={{ fontFamily:"var(--font-mono)", fontSize:22, fontWeight:700, lineHeight:1, marginBottom:3 }}>{num}</div>
      <div style={{ fontSize:11, color:"var(--color-text-secondary)", fontWeight:500 }}>{label}</div>
      <div style={{ fontSize:10, color:"var(--color-text-tertiary)", fontFamily:"var(--font-mono)" }}>{sub}</div>
    </div>
  );
}

function Badge({ val, type }) {
  const v = parseFloat(val);
  let bg, color, border;
  if (type === "pct") {
    if (isNaN(v))   { bg="#dbeafe"; color="#1d4ed8"; border="#93c5fd"; }
    else if (v>=25) { bg="#fee2e2"; color="#b91c1c"; border="#fca5a5"; }
    else if (v>=18) { bg="#ffedd5"; color="#c2410c"; border="#fdba74"; }
    else if (v>=10) { bg="#fef9c3"; color="#854d0e"; border="#fde047"; }
    else            { bg="#dcfce7"; color="#15803d"; border="#86efac"; }
  } else {
    if (v>=5)       { bg="#fee2e2"; color="#b91c1c"; border="#fca5a5"; }
    else if (v>=3)  { bg="#ffedd5"; color="#c2410c"; border="#fdba74"; }
    else if (v>=1)  { bg="#fef9c3"; color="#854d0e"; border="#fde047"; }
    else            { bg="#dcfce7"; color="#15803d"; border="#86efac"; }
  }
  return <span style={{ display:"inline-block", padding:"2px 7px", borderRadius:3,
    fontSize:10, fontWeight:600, background:bg, color, border:`1px solid ${border}` }}>{val}</span>;
}

const TH = ({children}) => <th style={{ padding:"7px 9px", textAlign:"left", fontSize:10, fontWeight:700,
  letterSpacing:1, textTransform:"uppercase", color:"var(--color-text-secondary)",
  borderBottom:"1px solid var(--color-border-tertiary)", background:"var(--color-background-secondary)", whiteSpace:"nowrap" }}>{children}</th>;
const TD = ({children, mono, bold, center}) => <td style={{ padding:"7px 9px",
  borderBottom:"1px solid var(--color-border-tertiary)", fontFamily:mono?"var(--font-mono)":undefined,
  fontSize:mono?11:12.5, fontWeight:bold?600:undefined, textAlign:center?"center":undefined }}>{children}</td>;

function ChartCard({ title, children, height=220 }) {
  return (
    <div style={{ background:"var(--color-background-secondary)", border:"1px solid var(--color-border-tertiary)",
      borderRadius:6, padding:16 }}>
      <div style={{ fontSize:11, fontWeight:600, color:"var(--color-text-primary)", marginBottom:12,
        paddingBottom:8, borderBottom:"1px solid var(--color-border-tertiary)" }}>{title}</div>
      <div style={{ height }}>{children}</div>
    </div>
  );
}

function SubLabel({ text }) {
  return <div style={{ fontSize:11, fontWeight:700, letterSpacing:1, textTransform:"uppercase",
    margin:"18px 0 8px", padding:"5px 10px", background:"var(--color-background-secondary)",
    borderLeft:"3px solid #f59e0b" }}>{text}</div>;
}
function ColTitle({ text }) {
  return <div style={{ fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:1,
    color:"var(--color-text-tertiary)", margin:"12px 0 6px" }}>{text}</div>;
}

const tooltipStyle = { background:"var(--color-background-primary)", border:"1px solid var(--color-border-tertiary)",
  borderRadius:4, fontSize:11, color:"var(--color-text-primary)" };

// ─── PAGES ────────────────────────────────────────────────
function Summary({ od, qa }) {
  const fqi = qa?.FQI?.cm || [];
  const fli = qa?.FLI?.cm || [];
  const fqiTot = fqi[fqi.length-1] || {};
  const fliTot = fli[fli.length-1] || {};

  const branchBarData = BRANCHES.map(b => {
    const br   = od.branchRows.find(r => r.branch===b) || {};
    const fqir = fqi.find(r => r.branch===b) || {};
    const flir = fli.find(r => r.branch===b) || {};
    return { branch: b.replace(" Mall","").replace(" One",""), total: br.total||0,
             open: br.open||0, fqiRed: fqir.redPct||0, fliRed: flir.redPct||0 };
  });

  const pieData = [
    { name:"Green",  value: fqiTot.green||0 },
    { name:"Yellow", value: fqiTot.yellow||0 },
    { name:"Orange", value: fqiTot.orange||0 },
    { name:"Red",    value: fqiTot.red||0 },
  ].filter(d => d.value > 0);

  return (
    <div>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:10, marginBottom:20 }}>
        <KPI num={od.allTotal}        label="All-time tickets" sub="All months"                           color="y" />
        <KPI num={od.allClosed}       label="Total closed"     sub={pct(od.allClosed,od.allTotal)+" closure"} color="g" />
        <KPI num={od.allOpen}         label="Currently open"   sub="Needs closure"                       color="r" />
        <KPI num={fmtINR(od.allCost)} label="All-time cost"    sub="Closed tickets only"                 color="b" />
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:10, marginBottom:20 }}>
        <KPI num={od.cmTotal}        label={od.curLabel+" tickets"} sub="Current month"        color="y" />
        <KPI num={od.cmOpen}         label="Open this month"        sub="Action needed"        color="r" />
        <KPI num={fqiTot.total||0}   label="FQI Inspections"        sub={od.curLabel}          color="b" />
        <KPI num={fliTot.total||0}   label="FLI Inspections"        sub={od.curLabel}          color="b" />
      </div>

      {/* Charts row 1 */}
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16, marginBottom:16 }}>
        <ChartCard title="Monthly Ticket Volume — Last 8 Months">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={od.mom} margin={{ top:4, right:8, left:0, bottom:0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
              <XAxis dataKey="ym" tick={{ fontSize:9 }} />
              <YAxis tick={{ fontSize:9 }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="tickets" fill="#f59e0b" radius={[3,3,0,0]} name="Tickets" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Monthly Cost Trend (₹L) — Last 8 Months">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={od.mom} margin={{ top:4, right:8, left:0, bottom:0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
              <XAxis dataKey="ym" tick={{ fontSize:9 }} />
              <YAxis tick={{ fontSize:9 }} tickFormatter={v => "₹"+v+"L"} />
              <Tooltip contentStyle={tooltipStyle} formatter={v => ["₹"+v+"L","Cost"]} />
              <Line type="monotone" dataKey="costL" stroke="#3b82f6" strokeWidth={2} dot={{ r:3 }} name="Cost ₹L" />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* Charts row 2 */}
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16, marginBottom:16 }}>
        <ChartCard title={`Branch — OD Open Tickets (${od.curLabel})`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={branchBarData} margin={{ top:4, right:8, left:0, bottom:0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
              <XAxis dataKey="branch" tick={{ fontSize:9 }} />
              <YAxis tick={{ fontSize:9 }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="total"  fill="#f59e0b" radius={[3,3,0,0]} name="Total" />
              <Bar dataKey="open"   fill="#ef4444" radius={[3,3,0,0]} name="Open"  />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title={`FQI Result Distribution — ${od.curLabel}`}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={pieData} cx="50%" cy="50%" outerRadius={80} dataKey="value" label={({ name, percent }) => `${name} ${(percent*100).toFixed(0)}%`} labelLine={false} fontSize={10}>
                {pieData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} />
            </PieChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* Branch Red % comparison */}
      <ChartCard title={`Branch FQI vs FLI Red % — ${od.curLabel}`} height={200}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={branchBarData} margin={{ top:4, right:8, left:0, bottom:0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
            <XAxis dataKey="branch" tick={{ fontSize:9 }} />
            <YAxis tick={{ fontSize:9 }} tickFormatter={v => v+"%"} />
            <Tooltip contentStyle={tooltipStyle} formatter={v => [v+"%"]} />
            <Legend wrapperStyle={{ fontSize:10 }} />
            <Bar dataKey="fqiRed" fill="#ef4444" radius={[3,3,0,0]} name="FQI Red %" />
            <Bar dataKey="fliRed" fill="#f97316" radius={[3,3,0,0]} name="FLI Red %" />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}

function OnDemand({ od }) {
  const branchChartData = od.branchRows.map(r => ({
    branch: r.branch.replace(" Mall","").replace(" One",""),
    total: r.total, closed: r.closed, open: r.open,
    cost: parseFloat((r.cost/100000).toFixed(2))
  }));

  return (
    <div>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:10, marginBottom:18 }}>
        <KPI num={od.allTotal}        label="All-time tickets" sub="All months"                           color="y" />
        <KPI num={od.allClosed}       label="Total closed"     sub={pct(od.allClosed,od.allTotal)+" closure"} color="g" />
        <KPI num={od.allOpen}         label="Currently open"   sub="Needs closure"                       color="r" />
        <KPI num={fmtINR(od.allCost)} label="All-time cost"    sub="Closed tickets only"                 color="b" />
      </div>

      <ColTitle text={od.curLabel + " — Current Month"} />
      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:10, marginBottom:18 }}>
        <KPI num={od.cmTotal}        label="Tickets raised" sub="Current month"         color="y" />
        <KPI num={od.cmClosed}       label="Closed"         sub={pct(od.cmClosed,od.cmTotal)} color="g" />
        <KPI num={od.cmOpen}         label="Open / pending" sub="Action needed"         color="r" />
        <KPI num={fmtINR(od.cmCost)} label="Month cost MTD" sub="Closed only"           color="b" />
      </div>

      {/* Charts */}
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16, marginBottom:18 }}>
        <ChartCard title="Branch — Tickets this Month">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={branchChartData} margin={{ top:4, right:8, left:0, bottom:0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
              <XAxis dataKey="branch" tick={{ fontSize:9 }} />
              <YAxis tick={{ fontSize:9 }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize:10 }} />
              <Bar dataKey="closed" fill="#10b981" radius={[3,3,0,0]} name="Closed" stackId="a" />
              <Bar dataKey="open"   fill="#ef4444" radius={[3,3,0,0]} name="Open"   stackId="a" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Branch — Month Cost (₹L)">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={branchChartData} margin={{ top:4, right:8, left:0, bottom:0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
              <XAxis dataKey="branch" tick={{ fontSize:9 }} />
              <YAxis tick={{ fontSize:9 }} tickFormatter={v => "₹"+v+"L"} />
              <Tooltip contentStyle={tooltipStyle} formatter={v => ["₹"+v+"L","Cost"]} />
              {branchChartData.map((b, i) => (
                <Bar key={b.branch} dataKey="cost" fill={Object.values(BRANCH_COLORS)[i]} radius={[3,3,0,0]} name="Cost ₹L" />
              ))}
              <Bar dataKey="cost" fill="#f59e0b" radius={[3,3,0,0]} name="Cost ₹L" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16, marginBottom:18 }}>
        <ChartCard title="Monthly Ticket Volume Trend">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={od.mom} margin={{ top:4, right:8, left:0, bottom:0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
              <XAxis dataKey="ym" tick={{ fontSize:9 }} />
              <YAxis tick={{ fontSize:9 }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Line type="monotone" dataKey="tickets" stroke="#f59e0b" strokeWidth={2} dot={{ r:3 }} name="Tickets" />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Monthly Cost Trend (₹L)">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={od.mom} margin={{ top:4, right:8, left:0, bottom:0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
              <XAxis dataKey="ym" tick={{ fontSize:9 }} />
              <YAxis tick={{ fontSize:9 }} tickFormatter={v => "₹"+v+"L"} />
              <Tooltip contentStyle={tooltipStyle} formatter={v => ["₹"+v+"L","Cost"]} />
              <Line type="monotone" dataKey="costL" stroke="#3b82f6" strokeWidth={2} dot={{ r:3 }} name="Cost ₹L" />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* Table */}
      <ColTitle text="Branch Breakdown — Current Month" />
      <table style={{ width:"100%", borderCollapse:"collapse", marginBottom:16 }}>
        <thead><tr><TH>Branch</TH><TH>Total</TH><TH>Closed</TH><TH>Open</TH><TH>Avg close days</TH><TH>Month cost</TH></tr></thead>
        <tbody>
          {od.branchRows.map((r,i) => (
            <tr key={i}>
              <TD bold>{r.branch}</TD><TD mono>{r.total}</TD>
              <TD><Badge val={r.closed} type="open" /></TD>
              <TD><Badge val={r.open} type="open" /></TD>
              <TD mono>{r.avgDays}</TD>
              <TD mono bold>{fmtINR(r.cost)}</TD>
            </tr>
          ))}
          {(()=>{ const t=od.branchRows.reduce((a,r)=>({total:a.total+r.total,closed:a.closed+r.closed,open:a.open+r.open,cost:a.cost+r.cost}),{total:0,closed:0,open:0,cost:0});
            return <tr style={{background:"var(--color-background-secondary)",fontWeight:600,borderTop:"2px solid var(--color-border-secondary)"}}>
              <td style={{padding:"7px 9px"}}>Total</td>
              <td style={{padding:"7px 9px",fontFamily:"var(--font-mono)",fontSize:11}}>{t.total}</td>
              <td style={{padding:"7px 9px",fontFamily:"var(--font-mono)",fontSize:11}}>{t.closed}</td>
              <td style={{padding:"7px 9px"}}><Badge val={t.open} type="open"/></td>
              <td style={{padding:"7px 9px",fontFamily:"var(--font-mono)",fontSize:11}}>—</td>
              <td style={{padding:"7px 9px",fontFamily:"var(--font-mono)",fontSize:11}}>{fmtINR(t.cost)}</td>
            </tr>;
          })()}
        </tbody>
      </table>

      <ColTitle text="Month-on-Month Trend Table" />
      <table style={{ width:"100%", borderCollapse:"collapse" }}>
        <thead><tr><TH>Month</TH><TH>Tickets</TH><TH>Cost</TH><TH>vs Prev</TH></tr></thead>
        <tbody>
          {od.mom.map((m,i)=>{ const prev=i>0?od.mom[i-1].cost:null; const chg=prev&&prev>0?(m.cost-prev)/prev*100:null;
            return <tr key={m.ym}><TD>{m.ym}</TD><TD mono>{m.tickets}</TD><TD mono>{fmtINR(m.cost)}</TD>
              <TD>{chg!==null?<span style={{fontSize:10,color:chg>0?"#ef4444":"#10b981"}}>{chg>0?"▲":"▼"} {Math.abs(chg).toFixed(1)}%</span>:"—"}</TD>
            </tr>;})}
        </tbody>
      </table>
    </div>
  );
}

function QualitySection({ qa, od }) {
  const buildBarData = (table) => table.filter(r => r.branch !== "TOTAL").map(r => ({
    branch: r.branch.replace(" Mall","").replace(" One",""),
    Green: r.green||0, Yellow: r.yellow||0, Orange: r.orange||0, Red: r.red||0,
    redPct: r.redPct||0
  }));

  return (
    <div>
      {["FQI","FLI"].map(type => (
        <div key={type}>
          <SubLabel text={type + " Inspections"} />

          {/* Charts for current month */}
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16, marginBottom:12 }}>
            <ChartCard title={`${type} Result by Branch — ${od.curLabel}`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={buildBarData(qa[type].cm)} margin={{ top:4, right:8, left:0, bottom:0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
                  <XAxis dataKey="branch" tick={{ fontSize:9 }} />
                  <YAxis tick={{ fontSize:9 }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize:10 }} />
                  <Bar dataKey="Green"  fill="#10b981" stackId="a" radius={[0,0,0,0]} />
                  <Bar dataKey="Yellow" fill="#f59e0b" stackId="a" />
                  <Bar dataKey="Orange" fill="#f97316" stackId="a" />
                  <Bar dataKey="Red"    fill="#ef4444" stackId="a" radius={[3,3,0,0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title={`${type} Red % by Branch — ${od.curLabel} vs ${od.prevLabel}`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={buildBarData(qa[type].cm).map((r,i) => ({
                    ...r, prevRedPct: buildBarData(qa[type].pm)[i]?.redPct || 0
                  }))}
                  margin={{ top:4, right:8, left:0, bottom:0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-tertiary)" />
                  <XAxis dataKey="branch" tick={{ fontSize:9 }} />
                  <YAxis tick={{ fontSize:9 }} tickFormatter={v => v+"%"} />
                  <Tooltip contentStyle={tooltipStyle} formatter={v => [v+"%"]} />
                  <Legend wrapperStyle={{ fontSize:10 }} />
                  <Bar dataKey="redPct"     fill="#ef4444" radius={[3,3,0,0]} name={od.curLabel}  />
                  <Bar dataKey="prevRedPct" fill="#fca5a5" radius={[3,3,0,0]} name={od.prevLabel} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          <ColTitle text={od.curLabel + " — Current Month"} />
          <table style={{ width:"100%", borderCollapse:"collapse", marginBottom:8 }}>
            <thead><tr><TH>Branch</TH><TH>Green</TH><TH>Yellow</TH><TH>Orange</TH><TH>Red</TH><TH>Total</TH><TH>Red %</TH><TH>Action %</TH></tr></thead>
            <tbody>
              {qa[type].cm.map((r,i) => (
                <tr key={i} style={{ background:r.branch==="TOTAL"?"var(--color-background-secondary)":undefined, fontWeight:r.branch==="TOTAL"?600:undefined }}>
                  <TD bold={r.branch==="TOTAL"}>{r.branch}</TD>
                  <TD mono>{r.green||0}</TD><TD mono>{r.yellow||0}</TD><TD mono>{r.orange||0}</TD>
                  <TD mono><Badge val={r.red||0} type="red" /></TD>
                  <TD mono bold>{r.total}</TD>
                  <TD><Badge val={r.redPctStr} type="pct" /></TD>
                  <TD><Badge val={r.actionPctStr} type="pct" /></TD>
                </tr>
              ))}
            </tbody>
          </table>

          <ColTitle text={od.prevLabel + " — Previous Month"} />
          <table style={{ width:"100%", borderCollapse:"collapse", marginBottom:8 }}>
            <thead><tr><TH>Branch</TH><TH>Green</TH><TH>Yellow</TH><TH>Orange</TH><TH>Red</TH><TH>Total</TH><TH>Red %</TH><TH>Action %</TH></tr></thead>
            <tbody>
              {qa[type].pm.map((r,i) => (
                <tr key={i} style={{ background:r.branch==="TOTAL"?"var(--color-background-secondary)":undefined, fontWeight:r.branch==="TOTAL"?600:undefined }}>
                  <TD bold={r.branch==="TOTAL"}>{r.branch}</TD>
                  <TD mono>{r.green||0}</TD><TD mono>{r.yellow||0}</TD><TD mono>{r.orange||0}</TD>
                  <TD mono><Badge val={r.red||0} type="red" /></TD>
                  <TD mono bold>{r.total}</TD>
                  <TD><Badge val={r.redPctStr} type="pct" /></TD>
                  <TD><Badge val={r.actionPctStr} type="pct" /></TD>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

// ─── APP ──────────────────────────────────────────────────
export default function App() {
  const [page, setPage]       = useState("summary");
  const [od, setOd]           = useState(null);
  const [qa, setQa]           = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);
  const [lastUpdate, setLastUpdate] = useState(null);

  const load = useCallback(async () => {
    try {
      setLoading(true); setError(null);
      const [odRows, qaRows] = await Promise.all([fetchTab(TABS.OD), fetchTab(TABS.QA)]);
      const odData = buildOD(odRows);
      const qaData = buildQA(qaRows, { curStart: odData.curStart, prevStart: odData.prevStart, prevEnd: odData.prevEnd, reportDate: odData.reportDate });
      setOd(odData); setQa(qaData);
      setLastUpdate(new Date().toLocaleTimeString("en-IN", { hour:"2-digit", minute:"2-digit" }));
    } catch(e) {
      setError("Failed to load. Make sure sheet is shared publicly (Anyone with link → Viewer).");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [load]);

  const PAGES = [
    { id:"summary",  label:"📊 Summary"   },
    { id:"ondemand", label:"🔧 On-Demand" },
    { id:"quality",  label:"🔍 FQI + FLI" },
  ];

  return (
    <div style={{ minHeight:"100vh", background:"var(--color-background-primary)", fontFamily:"var(--font-sans)" }}>
      {/* NAV */}
      <div style={{ background:"#111827", borderBottom:"3px solid #f59e0b", padding:"0 24px",
        display:"flex", alignItems:"center", justifyContent:"space-between", position:"sticky", top:0, zIndex:100 }}>
        <div style={{ display:"flex", alignItems:"center", gap:24 }}>
          <div style={{ padding:"12px 0" }}>
            <div style={{ fontSize:9, letterSpacing:2, color:"#f59e0b", textTransform:"uppercase", fontWeight:700 }}>CARS24 · HYD</div>
            <div style={{ fontSize:15, fontWeight:700, color:"#fff", lineHeight:1.2 }}>Ops Dashboard</div>
          </div>
          <div style={{ display:"flex", gap:4 }}>
            {PAGES.map(p => (
              <button key={p.id} onClick={() => setPage(p.id)} style={{
                padding:"6px 14px", borderRadius:4, border:"none", cursor:"pointer", fontSize:12, fontWeight:500,
                background: page===p.id ? "#f59e0b" : "transparent",
                color:       page===p.id ? "#111827"  : "#9ca3af", transition:"all .15s"
              }}>{p.label}</button>
            ))}
          </div>
        </div>
        <div style={{ display:"flex", alignItems:"center", gap:10 }}>
          {lastUpdate && <span style={{ fontSize:10, color:"#6b7280", fontFamily:"var(--font-mono)" }}>Updated {lastUpdate} · Auto-refresh 5min</span>}
          <button onClick={load} disabled={loading} style={{ padding:"5px 12px", borderRadius:4,
            border:"1px solid #374151", background:"transparent",
            color: loading?"#6b7280":"#f59e0b", fontSize:11, fontWeight:600,
            cursor: loading?"not-allowed":"pointer" }}>
            {loading ? "⟳ Loading..." : "↻ Refresh"}
          </button>
        </div>
      </div>

      {/* CONTENT */}
      <div style={{ maxWidth:960, margin:"24px auto", padding:"0 16px" }}>
        <div style={{ marginBottom:18, display:"flex", justifyContent:"space-between", alignItems:"flex-end" }}>
          <div>
            <div style={{ fontSize:18, fontWeight:700 }}>
              {page==="summary"?"Summary Overview":page==="ondemand"?"On-Demand Maintenance":"Quality Inspection — FQI + FLI"}
            </div>
            <div style={{ fontSize:11, color:"var(--color-text-tertiary)", marginTop:3, fontFamily:"var(--font-mono)" }}>
              Hyderabad · Live from Google Sheets · Auto-refreshes every 5 minutes
            </div>
          </div>
          {od && <div style={{ fontSize:11, color:"var(--color-text-tertiary)", textAlign:"right" }}>
            <div style={{ fontWeight:600, color:"var(--color-text-primary)" }}>{od.curLabel}</div>
            <div>Up to {od.reportDate.toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"})}</div>
          </div>}
        </div>

        {error && <div style={{ background:"#fef2f2", border:"1px solid #fecaca", borderLeft:"4px solid #ef4444",
          borderRadius:4, padding:"12px 16px", marginBottom:16, fontSize:13, color:"#b91c1c" }}>{error}</div>}

        {loading && !od && <div style={{ textAlign:"center", padding:80, color:"var(--color-text-tertiary)", fontSize:13 }}>
          ⟳ Loading live data from Google Sheets...
        </div>}

        {od && qa && (
          <>
            {page==="summary"  && <Summary  od={od} qa={qa} />}
            {page==="ondemand" && <OnDemand od={od} />}
            {page==="quality"  && <QualitySection qa={qa} od={od} />}
          </>
        )}
      </div>

      <div style={{ borderTop:"1px solid var(--color-border-tertiary)", padding:"14px 24px", marginTop:32,
        display:"flex", justifyContent:"space-between", fontSize:10, color:"var(--color-text-tertiary)" }}>
        <span>CARS24 · Operations · Hyderabad · <strong style={{ color:"#f59e0b" }}>CONFIDENTIAL</strong></span>
        <span style={{ fontFamily:"var(--font-mono)" }}>dhammalapati.akhil@cariotauto.com</span>
      </div>
    </div>
  );
}