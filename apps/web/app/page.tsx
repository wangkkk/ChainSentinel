"use client";

import { useCallback, useEffect, useState } from "react";

type Tab = "overview" | "contracts" | "findings" | "scans" | "fuzz" | "discovery" | "rules" | "users" | "account" | "audit";
type Json = Record<string, any>;

const chainOptions = [
  { value: "ethereum", label: "Ethereum" },
  { value: "bsc", label: "BNB Chain" },
  { value: "base", label: "Base" },
  { value: "polygon", label: "Polygon PoS" },
  { value: "arbitrum", label: "Arbitrum One" },
  { value: "optimism", label: "OP Mainnet" },
  { value: "avalanche", label: "Avalanche C-Chain" }
] as const;
const chainLabels: Record<number, string> = {
  1: "Ethereum", 56: "BNB Chain", 8453: "Base", 137: "Polygon PoS",
  42161: "Arbitrum One", 10: "OP Mainnet", 43114: "Avalanche C-Chain"
};
const chainIcons: Record<number, string> = {
  1: "Ξ", 56: "B", 8453: "◉", 137: "⬡", 42161: "A", 10: "O", 43114: "▲"
};
function chainLabel(chainId: number): string { return chainLabels[chainId] ?? `Chain ${chainId}`; }

const installedSolcVersions = [
  "0.8.30", "0.8.29", "0.8.28", "0.8.26", "0.8.24", "0.8.20",
  "0.8.17", "0.8.0", "0.7.6", "0.6.12", "0.5.17", "0.4.26"
];
function compareSolcVersion(left: string, right: string): number {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
function matchesSolcPragma(pragma: string, version: string): boolean {
  return pragma.split("||").some(alternative => {
    const constraints = [...alternative.matchAll(new RegExp("(\\^|~|>=|<=|>|<)?\\s*(\\d+\\.\\d+\\.\\d+)", "g"))];
    if (!constraints.length) return false;
    return constraints.every(match => {
      const operator = match[1] ?? "";
      const target = match[2];
      const comparison = compareSolcVersion(version, target);
      if (operator === "^") {
        const [major, minor] = target.split(".").map(Number);
        const [candidateMajor, candidateMinor] = version.split(".").map(Number);
        if (major === 0) return candidateMajor === 0 && candidateMinor === minor && comparison >= 0;
        return candidateMajor === major && comparison >= 0;
      }
      if (operator === "~") {
        const [major, minor] = target.split(".").map(Number);
        const [candidateMajor, candidateMinor] = version.split(".").map(Number);
        return candidateMajor === major && candidateMinor === minor && comparison >= 0;
      }
      if (operator === ">=") return comparison >= 0;
      if (operator === ">") return comparison > 0;
      if (operator === "<=") return comparison <= 0;
      if (operator === "<") return comparison < 0;
      return comparison === 0;
    });
  });
}
function resolveSolcVersion(source: string): string | null {
  const match = source.match(new RegExp("pragma\\s+solidity\\s+([^;]+);", "i"));
  if (!match) return "0.8.30";
  return installedSolcVersions.find(version => matchesSolcPragma(match[1], version)) ?? null;
}


const tabs: Array<{ id: Tab; label: string; icon: string }> = [
  { id: "overview", label: "总览", icon: "◫" },
  { id: "contracts", label: "合约档案", icon: "◇" },
  { id: "findings", label: "漏洞列表", icon: "⚑" },
  { id: "scans", label: "扫描任务", icon: "⌁" },
  { id: "fuzz", label: "深度模糊测试", icon: "⚗" },
  { id: "discovery", label: "链上发现", icon: "⌖" },
  { id: "rules", label: "自定义规则", icon: "⚙" },
  { id: "users", label: "用户管理", icon: "♙" },
  { id: "audit", label: "审计日志", icon: "≡" },
  { id: "account", label: "账号安全", icon: "⌑" }
];

async function api(path: string, init?: RequestInit): Promise<Json> {
  const response = await fetch(path, { ...init, cache: "no-store", headers: {
    ...(init?.body ? { "content-type": "application/json" } : {}),
    ...init?.headers
  }});
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    const body = type.includes("json") ? await response.json() : { error: await response.text() };
    throw new Error(body.message ?? body.error ?? `HTTP ${response.status}`);
  }
  return type.includes("json") ? response.json() : {};
}

function short(value: unknown, size = 12): string {
  const text = String(value ?? "—");
  return text.length > size * 2 ? `${text.slice(0, size)}…${text.slice(-size)}` : text;
}
function date(value: unknown): string {
  if (!value) return "—";
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.valueOf()) ? String(value) : parsed.toLocaleString("zh-CN");
}
function statusClass(value: unknown): string {
  const text = String(value ?? "").toLowerCase();
  if (["completed", "verified", "supported"].includes(text)) return "status good";
  if (["failed", "critical", "high", "unsupported"].includes(text)) return "status bad";
  if (["running", "queued", "pending", "paused", "medium"].includes(text)) return "status warn";
  return "status";
}

export default function Home() {
  const [active, setActive] = useState<Tab>("overview");
  const [data, setData] = useState<Json>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [chain, setChain] = useState("ethereum");
  const [startBlock, setStartBlock] = useState("19000000");
  const [endBlock, setEndBlock] = useState("19000100");
  const [ruleId, setRuleId] = useState("custom.tx-origin");
  const [ruleName, setRuleName] = useState("禁止使用 tx.origin 授权");
  const [ruleSeverity, setRuleSeverity] = useState("high");
  const [ruleMember, setRuleMember] = useState("origin");
  const [ruleBase, setRuleBase] = useState("tx");
  const [scanAddress, setScanAddress] = useState("");
  const [scanSource, setScanSource] = useState("pragma solidity 0.8.30;\n\ncontract Example {\n    function withdraw() external {\n        require(tx.origin == msg.sender);\n    }\n}");
  const [scanChain, setScanChain] = useState("ethereum");
  const [scanProfile, setScanProfile] = useState("standard");
  const [fuzzAddress, setFuzzAddress] = useState("");
  const [fuzzChain, setFuzzChain] = useState("ethereum");
  const [fuzzContractName, setFuzzContractName] = useState("EchidnaCounter");
  const [fuzzTestLimit, setFuzzTestLimit] = useState("10000");
  const [fuzzSeqLen, setFuzzSeqLen] = useState("50");
  const [fuzzSource, setFuzzSource] = useState("pragma solidity ^0.8.30;\n\ncontract Counter { uint256 public count; function inc() external { count++; } }\n\ncontract CounterTest { function test_increment() public { Counter c = new Counter(); c.inc(); require(c.count() == 1); } }\n\ncontract EchidnaCounter { uint256 public count; function inc() public { count++; } function echidna_count_nonnegative() public view returns (bool) { return count >= 0; } }");
  const [fuzzTask, setFuzzTask] = useState<Json | null>(null);
  const [fuzzBusy, setFuzzBusy] = useState(false);
  const [contractSearch, setContractSearch] = useState("");
  const [selectedContract, setSelectedContract] = useState<Json | null>(null);
  const [contractDetailLoading, setContractDetailLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [auth, setAuth] = useState<Json | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginTotpCode, setLoginTotpCode] = useState("");
  const [mfaSetup, setMfaSetup] = useState<Json | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState<string[]>([]);
  const [mfaDisablePassword, setMfaDisablePassword] = useState("");
  const [mfaDisableCode, setMfaDisableCode] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState("analyst");
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [passwordMfaCode, setPasswordMfaCode] = useState("");

  const load = useCallback(async (tab: Tab) => {
    setLoading(true); setError("");
    try {
      let result: Json;
      if (tab === "overview") {
        const [stats, scans, findings, jobs] = await Promise.all([
          api("/api/v1/stats"), api("/api/v1/scans?pageSize=8"), api("/api/v1/findings?pageSize=8"),
          api("/api/v1/discovery/jobs?pageSize=5")
        ]);
        result = { stats: stats.data, scans: scans.data, findings: findings.data, jobs: jobs.data };
      } else if (tab === "contracts") {
        result = await api(`/api/v1/contracts?page=1&pageSize=50${searchTerm ? `&search=${encodeURIComponent(searchTerm)}` : ""}`);
      } else if (tab === "findings") {
        result = await api("/api/v1/findings?page=1&pageSize=100");
      } else if (tab === "scans") {
        result = await api("/api/v1/scans?page=1&pageSize=100");
      } else if (tab === "fuzz") {
        result = await api("/api/v1/fuzz-tasks?page=1&pageSize=50");
      } else if (tab === "discovery") {
        result = await api("/api/v1/discovery/jobs?page=1&pageSize=100");
      } else if (tab === "users") {
        result = await api("/api/v1/users");
      } else if (tab === "audit") {
        result = await api("/api/v1/audit-logs?page=1&pageSize=100");
      } else if (tab === "account") {
        const mfa = await api("/api/v1/auth/mfa/status");
        result = { mfaStatus: mfa.data };
      } else {
        result = await api("/api/v1/custom-rules");
      }
      setData(result);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, [searchTerm]);

  useEffect(() => {
    api("/api/v1/auth/me")
      .then(result => setAuth(result.data))
      .catch(() => setAuth({ authenticated: false }))
      .finally(() => setAuthLoading(false));
  }, []);

  useEffect(() => {
    if (auth?.authenticated) void load(active);
  }, [active, load, auth?.authenticated]);


  async function login(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      const result = await api("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: loginEmail, password: loginPassword, ...(loginTotpCode ? { totpCode: loginTotpCode } : {}) })
      });
      setAuth({ ...result.data, authenticated: true });
      setLoginPassword(""); setLoginTotpCode("");
      setActive("overview");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function logout() {
    try { await api("/api/v1/auth/logout", { method: "POST", body: "{}" }); }
    finally { setAuth({ authenticated: false }); setData({}); setActive("overview"); }
  }

  async function openContract(row: Json) {
    setContractDetailLoading(true);
    setSelectedContract(null);
    setError("");
    try {
      const result = await api(`/api/v1/contracts/${row.chain_id}/${encodeURIComponent(String(row.address))}`);
      setSelectedContract(result.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setContractDetailLoading(false);
    }
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api("/api/v1/auth/password", { method: "POST", body: JSON.stringify({
        currentPassword, newPassword: nextPassword
      })});
      setCurrentPassword(""); setNextPassword(""); setPasswordMfaCode("");
      setError("密码已更新，其他登录会话已撤销。");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function createAsyncExport() {
    setExportBusy(true);
    try {
      const created = await api("/api/v1/exports/jobs", { method: "POST", body: "{}" });
      const exportId = created.data.exportId as string;
      setError("大型导出任务已创建，正在后台生成…");
      for (let attempt = 0; attempt < 90; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const status = await api(`/api/v1/exports/jobs/${exportId}`);
        if (status.data.status === "failed") throw new Error(status.data.error ?? "Excel 导出失败");
        if (status.data.status === "completed" && status.data.downloadUrl) {
          window.location.assign(status.data.downloadUrl);
          setError("大型 Excel 已生成，正在下载。");
          return;
        }
      }
      setError("导出仍在后台处理，可稍后通过任务 ID 查询：" + exportId);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setExportBusy(false); }
  }

  async function startMfaSetup() {
    try {
      const result = await api("/api/v1/auth/mfa/setup", { method: "POST", body: "{}" });
      setMfaSetup(result.data);
      setMfaCode("");
      setMfaRecoveryCodes([]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function enableMfa(event: React.FormEvent) {
    event.preventDefault();
    try {
      const result = await api("/api/v1/auth/mfa/enable", {
        method: "POST", body: JSON.stringify({ code: mfaCode })
      });
      setMfaRecoveryCodes(result.data.recoveryCodes ?? []);
      setMfaSetup(null); setMfaCode("");
      await load("account");
      setError("双重验证已启用。请立即保存下方恢复码，它们只显示这一次。");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function disableMfa(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api("/api/v1/auth/mfa/disable", {
        method: "POST", body: JSON.stringify({ currentPassword: mfaDisablePassword, code: mfaDisableCode })
      });
      setMfaDisablePassword(""); setMfaDisableCode(""); setMfaRecoveryCodes([]);
      await load("account");
      setError("双重验证已关闭。");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function createUser(event: React.FormEvent) {
    event.preventDefault();
    try {
      const result = await api("/api/v1/users", { method: "POST", body: JSON.stringify({
        email: newUserEmail, password: newUserPassword, role: newUserRole
      })});
      setNewUserEmail(""); setNewUserPassword("");
      if (result.data.emailVerificationRequired) setError(result.data.verificationEmailSent ? "账号已创建，验证邮件已发送。" : "账号已创建，但验证邮件未发送；请检查邮件服务配置后重发。");
      await load("users");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function resendVerification(user: Json) {
    try {
      await api(`/api/v1/users/${user.id}/verification`, { method: "POST", body: "{}" });
      setError("验证邮件已发送。");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function updateUser(user: Json, changes: Json) {
    try {
      await api(`/api/v1/users/${user.id}`, { method: "PATCH", body: JSON.stringify(changes) });
      await load("users");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function createDiscovery(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api("/api/v1/discovery/jobs", { method: "POST", body: JSON.stringify({
        chain, startBlock: Number(startBlock), endBlock: Number(endBlock), chunkSize: 100
      })});
      await load("discovery");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function controlJob(id: string, action: "pause" | "resume" | "cancel") {
    try {
      await api(`/api/v1/discovery/jobs/${id}/${action}`, { method: "POST", body: "{}" });
      await load("discovery");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function createRule(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api("/api/v1/custom-rules", { method: "POST", body: JSON.stringify({
        id: ruleId, name: ruleName, description: "检测 Solidity 源码中通过 tx.origin 进行身份授权的逻辑。",
        category: "access-control", severity: ruleSeverity, confidence: "high", enabled: true,
        match: { type: "member_access", base: ruleBase, member: ruleMember }
      })});
      await load("rules");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function testRule(rule: Json) {
    try {
      const compilerVersion = resolveSolcVersion(scanSource);
      if (!compilerVersion) throw new Error("源码声明的 Solidity 版本不在当前预装的 12 个版本中。");
      const result = await api(`/api/v1/custom-rules/${encodeURIComponent(rule.rule_key)}/test`, {
        method: "POST",
        body: JSON.stringify({
          chain: scanChain,
          address: scanAddress || "0x1111111111111111111111111111111111111111",
          compilerVersion,
          files: [{ path: "src/RuleTest.sol", content: scanSource }]
        })
      });
      setError(`规则试跑完成：${result.data.status}，命中 ${result.data.matchedCount} 项。`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function triageFinding(id: number, status: string, note: string) {
    try {
      await api(`/api/v1/findings/${id}/triage`, {
        method: "PATCH", body: JSON.stringify({ status, note: note.trim() || undefined })
      });
      await load("findings");
      setError("漏洞处理状态已更新。");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function showTriageHistory(id: number) {
    try {
      const result = await api(`/api/v1/findings/${id}/triage-history`);
      const history = (result.data ?? []).map((item: Json) =>
        `${date(item.created_at)} · ${item.actor} · ${item.old_status} → ${item.new_status}${item.note ? " · " + item.note : ""}`
      ).join("\\n");
      setError(history || "该漏洞暂无处理历史。");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function toggleRule(rule: Json) {
    try {
      await api(`/api/v1/custom-rules/${encodeURIComponent(rule.rule_key)}`, {
        method: "PUT", body: JSON.stringify({
          id: rule.rule_key, name: rule.name, description: rule.description, category: rule.category,
          severity: rule.severity, confidence: rule.confidence, enabled: !rule.enabled,
          match: rule.definition.match
        })
      });
      await load("rules");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function submitFuzz(event: React.FormEvent) {
    event.preventDefault();
    setFuzzBusy(true);
    try {
      const compilerVersion = resolveSolcVersion(fuzzSource);
      if (!compilerVersion) throw new Error("源码声明的 Solidity 版本不在当前预装的 12 个版本中。");
      const created = await api("/api/v1/fuzz-tasks", { method: "POST", body: JSON.stringify({
        chain: fuzzChain, address: fuzzAddress, contractName: fuzzContractName,
        compilerVersion, testLimit: Number(fuzzTestLimit), seqLen: Number(fuzzSeqLen),
        timeoutSeconds: 60, files: [{ path: "test/FuzzHarness.t.sol", content: fuzzSource }]
      })});
      const taskId = created.data.taskId as string;
      setFuzzTask({ id: taskId, status: "queued" });
      setActive("fuzz");
      setError("Foundry / Echidna 任务已排队：" + taskId);
      for (let attempt = 0; attempt < 180; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        const current = await api("/api/v1/fuzz-tasks/" + taskId);
        setFuzzTask(current.data);
        if (["completed","failed","blocked"].includes(current.data.status)) break;
      }
      await load("fuzz");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setFuzzBusy(false); }
  }

  async function submitScan(event: React.FormEvent) {
    event.preventDefault();
    try {
      const compilerVersion = resolveSolcVersion(scanSource);
      if (!compilerVersion) throw new Error("源码声明的 Solidity 版本不在当前预装的 12 个版本中。");
      const result = await api("/api/v1/scans", { method: "POST", body: JSON.stringify({
        chain: scanChain, address: scanAddress, reason: "manual", compilerVersion,
        analysisProfile: scanProfile, files: [{ path: "src/Example.sol", content: scanSource }]
      })});
      setError(`扫描任务已创建：${result.data.taskId}`);
      setActive("scans");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  if (authLoading) return <div className="login-screen"><div className="login-card">正在验证登录状态…</div></div>;
  if (!auth?.authenticated) return <div className="login-screen">
    <form className="login-card" onSubmit={login}>
      <div className="brand"><div className="brand-mark">CS</div><div><strong>ChainSentinel</strong><small>CONTRACT SECURITY</small></div></div>
      <div className="eyebrow">SECURE WORKSPACE</div>
      <h1>登录控制台</h1>
      <p>使用管理员创建的账号访问合约安全监控。</p>
      {error && <div className="notice" role="alert">{error}</div>}
      <label>邮箱<input type="email" autoComplete="username" required value={loginEmail} onChange={e=>setLoginEmail(e.target.value)}/></label>
      <label>密码<input type="password" autoComplete="current-password" required value={loginPassword} onChange={e=>setLoginPassword(e.target.value)}/></label>
      <label>动态验证码 / 恢复码（启用双重验证时填写）<input inputMode="numeric" autoComplete="one-time-code" value={loginTotpCode} onChange={e=>setLoginTotpCode(e.target.value)}/></label>
      <button className="button primary" type="submit">登录</button>
    </form>
  </div>;

  const stats = data.stats ?? {};
  const totals = stats.totals ?? {};

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">CS</div><div><strong>ChainSentinel</strong><small>CONTRACT SECURITY</small></div></div>
      <div className="nav-label">工作区</div>
      <nav>{tabs.filter(tab => (!["users","audit"].includes(tab.id) || auth?.role === "admin") && (auth?.id !== "development" || !["users","audit","account"].includes(tab.id))).map(tab => <button key={tab.id} className={active === tab.id ? "nav-item active" : "nav-item"} onClick={() => setActive(tab.id)}><span>{tab.icon}</span>{tab.label}</button>)}</nav>
      <div className="sidebar-bottom"><span className="pulse"></span> API 控制台代理已启用<small>服务端 Token，不暴露在浏览器</small></div>
    </aside>
    <main className="main">
      <header className="topbar"><div><div className="eyebrow">EVM SECURITY OPERATIONS</div><h1>{tabs.find(t => t.id === active)?.label}</h1></div>
        <div className="top-actions"><span className="live-dot"></span><span>{auth.email} · {auth.role}</span><button className="button secondary" onClick={() => void load(active)}>刷新数据 ↻</button><a className="button primary" href="/api/v1/exports/contracts.xlsx">快速导出 ↓</a><button className="button secondary" disabled={exportBusy} onClick={()=>void createAsyncExport()}>{exportBusy ? "后台生成中…" : "大型导出"}</button>{auth.id !== "development" && <button className="button secondary" onClick={() => void logout()}>退出</button>}</div>
      </header>
      {error && <div className="notice" role="status">{error}<button onClick={() => setError("")}>×</button></div>}
      {loading && <div className="loading-line"></div>}

      {active === "overview" && <div className="content">
        <section className="hero"><div><div className="eyebrow">SECURITY OVERVIEW</div><h2>让链上合约风险<br/><em>尽早浮出水面。</em></h2><p>自动发现部署、获取已验证源码，并通过多引擎分析持续跟踪风险。</p></div><div className="hero-art"><div className="orb orb-one"></div><div className="orb orb-two"></div><div className="scan-ring"></div><div className="hero-code">0x<br/>EVM<br/>SECURE</div></div></section>
        <section className="metric-grid">
          <Metric label="已发现合约" value={totals.contracts ?? "—"} hint="跨链合约档案"/>
          <Metric label="部署记录" value={totals.deployments ?? "—"} hint="包含代理部署"/>
          <Metric label="扫描任务" value={totals.scans ?? "—"} hint="多引擎执行记录"/>
          <Metric label="漏洞记录" value={totals.findings ?? "—"} hint="跨引擎归并结果" accent/>
        </section>
        <section className="two-column">
          <div className="panel"><PanelTitle title="漏洞严重程度" sub="当前归档漏洞分布"/>
            {(stats.severities ?? []).length ? <div className="severity-list">{stats.severities.map((item: Json) => <div className="severity-row" key={item.severity}><span className={`severity-dot ${item.severity}`}></span><span>{item.severity}</span><strong>{item.count}</strong><div className="bar"><i style={{width:`${Math.min(100, Number(item.count) / Math.max(1, Number(totals.findings)) * 100)}%`}}/></div></div>)}</div> : <Empty text="暂无漏洞统计数据"/>}
          </div>
          <div className="panel"><PanelTitle title="链分布" sub="按链统计合约与部署"/>
            <div className="chain-list">{(stats.chains ?? []).map((item: Json) => <div className="chain-row" key={item.chain_id}><div className="chain-icon">{chainIcons[Number(item.chain_id)] ?? "◉"}</div><div><strong>{chainLabel(Number(item.chain_id))}</strong><small>Chain ID {item.chain_id}</small></div><b>{item.contracts}</b><small>合约</small></div>)}</div>
          </div>
        </section>
        <section className="two-column">
          <div className="panel"><PanelTitle title="最近扫描" sub="最新任务执行状态"/><ScanTable rows={data.scans ?? []}/></div>
          <div className="panel"><PanelTitle title="最近漏洞" sub="按风险等级排序"/><FindingTable rows={data.findings ?? []}/></div>
        </section>
      </div>}

      {active === "contracts" && <div className="content"><div className="toolbar"><div><h2>合约档案</h2><p>查看发现的合约、源码状态和历史扫描情况。</p></div><div className="inline"><input value={contractSearch} onChange={e=>setContractSearch(e.target.value)} placeholder="搜索合约地址"/><button className="button secondary" onClick={()=>{setSelectedContract(null);setSearchTerm(contractSearch);}}>搜索</button></div></div>
        {contractDetailLoading && <div className="panel"><div className="loading-line"></div><p>正在加载合约详情…</p></div>}
        {selectedContract && <section className="panel contract-detail">
          <div className="detail-heading"><div><div className="eyebrow">CONTRACT DETAIL · CHAIN {selectedContract.contract.chain_id}</div><h2 className="mono">{selectedContract.contract.address}</h2><p>首次发现：{date(selectedContract.contract.first_seen_at)} · 源码状态：{selectedContract.contract.source_status ?? (selectedContract.contract.is_verified ? "verified" : "unverified")}</p></div><button className="button secondary" onClick={()=>setSelectedContract(null)}>关闭详情 ×</button></div>
          <div className="detail-grid">
            <div className="subpanel"><strong>部署记录</strong><b>{selectedContract.deployments?.length ?? 0}</b></div>
            <div className="subpanel"><strong>扫描任务</strong><b>{selectedContract.scans?.length ?? 0}</b></div>
            <div className="subpanel"><strong>漏洞记录</strong><b>{selectedContract.findings?.length ?? 0}</b></div>
            <div className="subpanel"><strong>代理关系</strong><b>{selectedContract.proxyRelations?.length ?? 0}</b></div>
          </div>
          <div className="detail-section"><PanelTitle title="代理关系" sub="当前识别到的代理实现与 Facet；部分识别结果不会被当作完整状态"/>
            {selectedContract.proxyRelations?.length ? <table><thead><tr><th>角色</th><th>代理类型</th><th>代理地址</th><th>实现地址</th><th>Beacon</th><th>最近检测</th></tr></thead><tbody>{selectedContract.proxyRelations.map((item:Json,i:number)=><tr key={i}><td>{item.relation_role === "proxy" ? "代理" : "实现合约"}</td><td>{item.proxy_type}</td><td className="mono">{item.proxy_address}</td><td className="mono">{item.implementation_address}</td><td className="mono">{item.beacon_address ?? "—"}</td><td>{date(item.detected_at)}</td></tr>)}</tbody></table> : <Empty text="暂无代理关系"/>}
          </div>
          <div className="detail-section"><PanelTitle title="代理升级历史" sub="按观测时间倒序；相邻重复快照会自动合并，不完整的 Diamond 观测会明确标记"/>
            {selectedContract.proxyHistory?.length ? <div className="history-list">{selectedContract.proxyHistory.map((item:Json)=><article className="history-item" key={item.id}>
              <div className="history-meta"><strong>{item.proxy_type}</strong><Status value={item.is_complete ? "completed" : "partial"}/><time>{date(item.observed_at)}</time><span className="mono">#{item.id}</span></div>
              {item.implementation_address && <p>Implementation：<span className="mono">{item.implementation_address}</span></p>}
              {item.beacon_address && <p>Beacon：<span className="mono">{item.beacon_address}</span></p>}
              {Array.isArray(item.facets) && item.facets.length > 0 && <div className="facet-list">{item.facets.map((facet:Json)=><div key={facet.address}><span className="mono">{facet.address}</span><small>{Array.isArray(facet.selectors) ? facet.selectors.join(", ") : "未返回 selector"}</small></div>)}</div>}
              {!item.is_complete && <p className="warning-text">本次观测不完整，不能据此认定未返回的 Facet 已被移除。</p>}
            </article>)}</div> : <Empty text="暂无代理升级历史"/>}
          </div>
          <div className="detail-section"><PanelTitle title="Facet 明细" sub="当前保存的 Diamond Facet 与函数选择器"/>
            {selectedContract.proxyFacets?.length ? <table><thead><tr><th>Facet 地址</th><th>函数选择器</th><th>检测时间</th></tr></thead><tbody>{selectedContract.proxyFacets.map((facet:Json)=><tr key={facet.facet_address}><td className="mono">{facet.facet_address}</td><td className="mono">{Array.isArray(facet.function_selectors) ? facet.function_selectors.join(", ") : "—"}</td><td>{date(facet.detected_at)}</td></tr>)}</tbody></table> : <Empty text="暂无 Facet 记录"/>}
          </div>
          <div className="detail-section"><PanelTitle title="最近扫描" sub="最多显示 100 条"/>
            {selectedContract.scans?.length ? <table><thead><tr><th>任务 ID</th><th>状态</th><th>原因</th><th>创建时间</th><th>结束时间</th></tr></thead><tbody>{selectedContract.scans.slice(0,20).map((scan:Json)=><tr key={scan.id}><td className="mono">{short(scan.id)}</td><td><Status value={scan.status}/></td><td>{scan.reason ?? "—"}</td><td>{date(scan.created_at)}</td><td>{date(scan.finished_at)}</td></tr>)}</tbody></table> : <Empty text="暂无扫描记录"/>}
          </div>
          <div className="detail-section"><PanelTitle title="漏洞记录" sub="当前合约归档的漏洞"/>
            {selectedContract.findings?.length ? <FindingTable rows={selectedContract.findings.slice(0,20)} detailed/> : <Empty text="暂无漏洞记录"/>}
          </div>
        </section>}
        <div className="panel"><table><thead><tr><th>链</th><th>合约地址</th><th>源码</th><th>部署</th><th>扫描</th><th>漏洞</th><th>代理类型</th><th>代理目标</th><th>首次发现</th></tr></thead><tbody>{(data.data ?? []).map((row:Json)=><tr key={row.id}><td>{row.chain_id}</td><td><button className="text-button mono" onClick={()=>void openContract(row)}>{short(row.address,10)}</button></td><td><Status value={row.source_status ?? (row.is_verified?"verified":"unverified")}/></td><td>{row.deployment_count}</td><td>{row.scan_count}</td><td>{row.finding_count}</td><td>{row.proxy_type ?? "—"}</td><td>{row.proxy_target_count ?? 0}</td><td>{date(row.first_seen_at)}</td></tr>)}</tbody></table>{!data.data?.length&&<Empty text="暂无合约记录"/>}</div>
      </div>}

      {active === "findings" && <div className="content"><div className="toolbar"><div><h2>漏洞列表</h2><p>来自 Slither、Wake、Mythril 和自定义规则的归一化结果。</p></div><span className="count">{data.pagination?.total ?? (data.data?.length ?? 0)} 条记录</span></div><div className="panel"><FindingTable rows={data.data ?? []} detailed canEdit={auth.role !== "viewer"} onTriage={triageFinding} onHistory={showTriageHistory}/></div></div>}

      {active === "scans" && <div className="content"><div className="toolbar"><div><h2>扫描任务</h2><p>提交源码，或查看自动采集源码触发的扫描任务。</p></div></div>
        <div className="panel form-panel"><PanelTitle title="提交 Solidity 源码" sub="根据源码编译版本自动选择预装编译器（12 个版本）"/><form onSubmit={submitScan} className="form-grid"><label>目标链<select value={scanChain} onChange={e=>setScanChain(e.target.value)}>{chainOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label>合约地址<input required value={scanAddress} onChange={e=>setScanAddress(e.target.value)} placeholder="0x..."/></label><label>分析配置<select value={scanProfile} onChange={e=>setScanProfile(e.target.value)}><option value="standard">标准分析（Slither + Wake）</option><option value="deep">深度分析（追加 Mythril）</option></select></label><label className="full">Solidity 源码<textarea rows={8} value={scanSource} onChange={e=>setScanSource(e.target.value)}/></label><div className="full"><button className="button primary">创建扫描任务</button></div></form></div>
        <div className="panel"><PanelTitle title="扫描历史" sub="最近 100 条任务"/><ScanTable rows={data.data ?? []} detailed/></div>
      </div>}

      {active === "fuzz" && <div className="content">
        <div className="toolbar"><div><h2>Foundry + Echidna 深度测试</h2><p>提交 Foundry 测试与 Echidna 不变量，Runner 在隔离容器中本地模拟执行，不连接主网、不广播交易。</p></div></div>
        {auth.role !== "viewer" && <div className="panel form-panel">
          <PanelTitle title="创建模糊测试任务" sub="需要提供 test_ 测试函数和 echidna_ 布尔属性；支持 12 个预装 Solidity 版本（按源码版本选择）"/>
          <form className="form-grid" onSubmit={submitFuzz}>
            <label>目标链<select value={fuzzChain} onChange={e=>setFuzzChain(e.target.value)}>{chainOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label>目标合约地址<input required pattern="0x[0-9a-fA-F]{40}" value={fuzzAddress} onChange={e=>setFuzzAddress(e.target.value)} placeholder="0x..."/></label>
            <label>模糊测试合约名<input required pattern="[A-Za-z_][A-Za-z0-9_]{0,79}" value={fuzzContractName} onChange={e=>setFuzzContractName(e.target.value)}/></label>
            <label>测试序列数<input type="number" min="100" max="100000" value={fuzzTestLimit} onChange={e=>setFuzzTestLimit(e.target.value)}/></label>
            <label>每条序列最大交易数<input type="number" min="1" max="100" value={fuzzSeqLen} onChange={e=>setFuzzSeqLen(e.target.value)}/></label>
            <label className="full">Solidity Harness（Foundry test_ + Echidna echidna_）<textarea rows={12} spellCheck={false} value={fuzzSource} onChange={e=>setFuzzSource(e.target.value)}/></label>
            <div className="full"><button className="button primary" disabled={fuzzBusy}>{fuzzBusy ? "测试运行中…" : "创建深度测试任务"}</button></div>
          </form>
        </div>}
        {fuzzTask && <div className="panel"><PanelTitle title="当前任务" sub={fuzzTask.id}/><Status value={fuzzTask.status}/>{fuzzTask.results?.engines?.map((engine:Json)=><div key={engine.engine} className="subpanel"><strong>{engine.engine}</strong> · <Status value={engine.status}/>{engine.error && <p>{engine.error}</p>}</div>)}{(fuzzTask.results?.findings?.length ?? 0) > 0 && <FindingTable rows={fuzzTask.results.findings} detailed/>}</div>}
        <div className="panel"><PanelTitle title="模糊测试历史" sub="最近 50 条任务；任务结果受账号权限控制"/><table><thead><tr><th>任务 ID</th><th>链</th><th>合约地址</th><th>测试合约</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{(data.data ?? []).map((task:Json)=><tr key={task.id}><td className="mono">{short(task.id)}</td><td>{task.chain}</td><td className="mono">{short(task.address)}</td><td>{task.contract_name}</td><td><Status value={task.status}/></td><td>{date(task.created_at)}</td><td><button className="text-button" onClick={async()=>{try{const result=await api("/api/v1/fuzz-tasks/"+task.id);setFuzzTask(result.data);}catch(e){setError(e instanceof Error?e.message:String(e));}}}>查看结果</button></td></tr>)}</tbody></table>{!data.data?.length&&<Empty text="暂无模糊测试任务"/>}</div>
      </div>}

      {active === "discovery" && <div className="content"><div className="toolbar"><div><h2>链上发现</h2><p>指定区块范围回溯部署记录；实时监控独立运行。</p></div></div>
        <div className="panel form-panel"><PanelTitle title="创建历史回溯任务" sub="包含起止区块，最多 1,000,001 个区块"/><form className="form-grid compact" onSubmit={createDiscovery}><label>目标链<select value={chain} onChange={e=>setChain(e.target.value)}>{chainOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label>起始区块<input type="number" min="0" value={startBlock} onChange={e=>setStartBlock(e.target.value)}/></label><label>结束区块<input type="number" min="0" value={endBlock} onChange={e=>setEndBlock(e.target.value)}/></label><div className="align-end"><button className="button primary">开始回溯</button></div></form></div>
        <div className="panel"><PanelTitle title="发现任务" sub="可暂停、恢复或取消"/><table><thead><tr><th>链</th><th>区块范围</th><th>进度</th><th>状态</th><th>Trace</th><th>操作</th></tr></thead><tbody>{(data.data ?? []).map((job:Json)=><tr key={job.id}><td>{job.chain_id}</td><td className="mono">{job.start_block} – {job.end_block}</td><td className="mono">{job.next_block} / {job.end_block}</td><td><Status value={job.status}/></td><td><Status value={job.trace_status}/></td><td className="actions">{job.status==="running"||job.status==="queued"?<button onClick={()=>void controlJob(job.id,"pause")}>暂停</button>:null}{job.status==="paused"?<button onClick={()=>void controlJob(job.id,"resume")}>恢复</button>:null}{["running","queued","paused"].includes(job.status)?<button className="danger-link" onClick={()=>void controlJob(job.id,"cancel")}>取消</button>:null}</td></tr>)}</tbody></table>{!data.data?.length&&<Empty text="暂无发现任务"/>}</div>
      </div>}

      {active === "rules" && <div className="content"><div className="toolbar"><div><h2>自定义漏洞规则</h2><p>使用受限 Solidity AST 匹配规则扩展检测，不执行用户上传代码。</p></div></div>
        <div className="panel form-panel"><PanelTitle title="新增 AST 规则" sub="首版支持 member_access 和 function_call"/><form className="form-grid" onSubmit={createRule}><label>规则 ID<input value={ruleId} onChange={e=>setRuleId(e.target.value)} required/></label><label>规则名称<input value={ruleName} onChange={e=>setRuleName(e.target.value)} required/></label><label>匹配对象<select value={ruleBase} onChange={e=>setRuleBase(e.target.value)}><option value="tx">tx</option><option value="block">block</option><option value="msg">msg</option></select></label><label>成员名称<input value={ruleMember} onChange={e=>setRuleMember(e.target.value)}/></label><label>严重程度<select value={ruleSeverity} onChange={e=>setRuleSeverity(e.target.value)}><option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option><option value="informational">Informational</option></select></label><div className="align-end"><button className="button primary">创建规则</button></div></form></div>
        <div className="panel"><PanelTitle title="规则列表" sub="启用的规则会参与后续扫描"/><table><thead><tr><th>ID</th><th>规则</th><th>类别</th><th>严重程度</th><th>版本</th><th>状态</th><th>操作</th></tr></thead><tbody>{(data.data ?? []).map((rule:Json)=><tr key={rule.rule_key}><td className="mono">{rule.rule_key}</td><td>{rule.name}</td><td>{rule.category}</td><td><Status value={rule.severity}/></td><td>v{rule.version}</td><td><Status value={rule.enabled?"enabled":"disabled"}/></td><td><button className="text-button" onClick={()=>void testRule(rule)}>试跑</button><button className="text-button" onClick={()=>void toggleRule(rule)}>{rule.enabled?"停用":"启用"}</button></td></tr>)}</tbody></table>{!data.data?.length&&<Empty text="暂无自定义规则"/>}</div>
      </div>}

      {active === "users" && auth.role === "admin" && <div className="content">
        <div className="toolbar"><div><h2>用户与角色</h2><p>管理员可创建账号、调整角色或停用账号。至少保留一个启用的管理员。</p></div></div>
        <div className="panel form-panel"><PanelTitle title="创建用户" sub="密码至少 12 位；新用户默认分析员角色"/><form className="form-grid" onSubmit={createUser}>
          <label>邮箱<input type="email" required value={newUserEmail} onChange={e=>setNewUserEmail(e.target.value)}/></label>
          <label>初始密码<input type="password" minLength={12} required value={newUserPassword} onChange={e=>setNewUserPassword(e.target.value)}/></label>
          <label>角色<select value={newUserRole} onChange={e=>setNewUserRole(e.target.value)}><option value="analyst">分析员</option><option value="viewer">只读用户</option><option value="admin">管理员</option></select></label>
          <div className="align-end"><button className="button primary">创建账号</button></div>
        </form></div>
        <div className="panel"><PanelTitle title="账号列表" sub="停用账号会立即撤销其现有会话"/>
          <table><thead><tr><th>邮箱</th><th>邮箱验证</th><th>角色</th><th>状态</th><th>最近登录</th><th>创建时间</th><th>操作</th></tr></thead><tbody>
          {(data.data ?? []).map((user:Json)=><tr key={user.id}>
            <td>{user.email}</td><td>{user.email_verified_at ? <Status value="verified"/> : <><Status value="unverified"/><button className="text-button" onClick={()=>void resendVerification(user)}>重发验证</button></>}</td><td><select disabled={user.id===auth.id} value={user.role} onChange={e=>void updateUser(user,{role:e.target.value})}><option value="admin">管理员</option><option value="analyst">分析员</option><option value="viewer">只读用户</option></select></td>
            <td><Status value={user.is_active?"active":"disabled"}/></td><td>{date(user.last_login_at)}</td><td>{date(user.created_at)}</td>
            <td><button className="text-button" disabled={user.id===auth.id} onClick={()=>void updateUser(user,{isActive:!user.is_active})}>{user.is_active?"停用":"启用"}</button></td>
          </tr>)}</tbody></table>{!data.data?.length&&<Empty text="暂无用户"/>}
        </div>
      </div>}

      {active === "audit" && auth.role === "admin" && <div className="content">
        <div className="toolbar"><div><h2>操作审计</h2><p>记录登录、账号管理和安全相关操作。</p></div></div>
        <div className="panel"><table><thead><tr><th>时间</th><th>操作者</th><th>操作</th><th>对象</th><th>详情</th></tr></thead><tbody>
          {(data.data ?? []).map((entry:Json)=><tr key={entry.id}><td>{date(entry.created_at)}</td><td>{entry.actor_email ?? entry.actor_label}</td><td className="mono">{entry.action}</td><td>{entry.target_type ?? "—"} {entry.target_id ?? ""}</td><td className="mono">{JSON.stringify(entry.details ?? {})}</td></tr>)}
        </tbody></table>{!data.data?.length&&<Empty text="暂无审计记录"/>}</div>
      </div>}

      {active === "account" && <div className="content">
        <div className="toolbar"><div><h2>账号安全</h2><p>当前账号：{auth.email}（{auth.role}）</p></div></div>
        <div className="panel form-panel"><PanelTitle title="修改密码" sub="密码至少 12 位；修改后其他设备的登录会话将失效"/>
          <form className="form-grid" onSubmit={changePassword}>
            <label>当前密码<input type="password" autoComplete="current-password" required value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)}/></label>
            <label>新密码<input type="password" autoComplete="new-password" minLength={12} required value={nextPassword} onChange={e=>setNextPassword(e.target.value)}/></label>
            {data.mfaStatus?.enabled && <label>动态验证码或未使用的恢复码<input required value={passwordMfaCode} onChange={e=>setPasswordMfaCode(e.target.value)}/></label>}
            <div className="align-end"><button className="button primary">更新密码</button></div>
          </form>
        </div>
        <div className="panel form-panel">
          <PanelTitle title="双重验证（TOTP）" sub="兼容 Google Authenticator、Microsoft Authenticator 等 TOTP 应用；恢复码仅显示一次"/>
          <p>当前状态：<Status value={data.mfaStatus?.enabled ? "enabled" : "disabled"}/></p>
          {!data.mfaStatus?.enabled && !mfaSetup && <button className="button primary" onClick={()=>void startMfaSetup()}>设置双重验证</button>}
          {mfaSetup && <div className="form-grid">
            <p>在认证器应用中手动添加以下密钥，或复制 otpauth URI：</p>
            <p className="mono">密钥：{mfaSetup.secret}</p>
            <p className="mono">URI：{mfaSetup.otpauthUri}</p>
            <form className="form-grid" onSubmit={enableMfa}>
              <label>认证器中的 6 位验证码<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={mfaCode} onChange={e=>setMfaCode(e.target.value)}/></label>
              <div className="align-end"><button className="button primary">验证并启用</button></div>
            </form>
          </div>}
          {mfaRecoveryCodes.length > 0 && <div className="notice">
            <strong>一次性恢复码（仅显示本次）</strong>
            <p>请离线保存。每个恢复码只能使用一次。</p>
            <div className="mono">{mfaRecoveryCodes.join(" · ")}</div>
            <button className="button secondary" onClick={()=>void navigator.clipboard.writeText(mfaRecoveryCodes.join("\n"))}>复制恢复码</button>
          </div>}
          {data.mfaStatus?.enabled && <form className="form-grid" onSubmit={disableMfa}>
            <label>当前密码<input type="password" required value={mfaDisablePassword} onChange={e=>setMfaDisablePassword(e.target.value)}/></label>
            <label>动态验证码或未使用的恢复码<input required value={mfaDisableCode} onChange={e=>setMfaDisableCode(e.target.value)}/></label>
            <div className="align-end"><button className="button secondary">关闭双重验证</button></div>
          </form>}
        </div>
      </div>}
    </main>
  </div>;
}

function Metric({label,value,hint,accent=false}:{label:string;value:unknown;hint:string;accent?:boolean}) {
  return <div className={accent?"metric accent":"metric"}><span>{label}</span><strong>{String(value ?? "—")}</strong><small>{hint}</small></div>;
}
function PanelTitle({title,sub}:{title:string;sub:string}) { return <div className="panel-title"><div><h3>{title}</h3><p>{sub}</p></div><span className="panel-mark">CS / 01</span></div>; }
function Empty({text}:{text:string}) { return <div className="empty">{text}</div>; }
function Status({value}:{value:unknown}) { return <span className={statusClass(value)}>{String(value ?? "unknown")}</span>; }
function ScanTable({rows,detailed=false}:{rows:Json[];detailed?:boolean}) {
  return <table><thead><tr><th>任务 ID</th><th>合约</th><th>状态</th><th>分析配置</th>{detailed&&<th>创建时间</th>}</tr></thead><tbody>{rows.map(row=><tr key={row.id}><td className="mono">{short(row.id,7)}</td><td className="mono">{short(row.address,8)}</td><td><Status value={row.status}/></td><td>{row.analysis_profile ?? "standard"}</td>{detailed&&<td>{date(row.created_at)}</td>}</tr>)}</tbody></table>;
}
function FindingTable({rows,detailed=false,canEdit=false,onTriage,onHistory}:{rows:Json[];detailed?:boolean;canEdit?:boolean;onTriage?:(id:number,status:string,note:string)=>void;onHistory?:(id:number)=>void}) {
  const [drafts,setDrafts] = useState<Record<string,{status:string;note:string}>>({});
  return <table><thead><tr><th>风险</th><th>漏洞</th><th>合约</th><th>类别</th><th>处理状态</th>{detailed&&<><th>源码位置</th><th>复核操作</th></>}</tr></thead><tbody>{rows.map(row=>{
    const key=String(row.id);
    const draft=drafts[key] ?? {status:String(row.status ?? "needs_review"),note:String(row.review_note ?? "")};
    return <tr key={row.id}>
      <td><Status value={row.severity}/><small>风险分 {row.risk_score ?? "—"} · {row.risk_level ?? "—"}</small></td>
      <td>{row.title}</td><td className="mono">{short(row.address,7)}</td><td>{row.category}</td>
      <td><Status value={row.status ?? "needs_review"}/></td>
      {detailed&&<td className="mono">{row.source_path ?? "—"}:{row.source_line ?? "—"}</td>}
      {detailed&&<td>{canEdit&&onTriage?<div className="triage-controls">
        <select value={draft.status} onChange={e=>setDrafts(current=>({...current,[key]:{...draft,status:e.target.value}}))}>
          <option value="needs_review">待复核</option><option value="confirmed">已确认</option>
          <option value="false_positive">误报</option><option value="accepted_risk">接受风险</option><option value="resolved">已修复</option>
        </select>
        <textarea rows={2} placeholder="误报/接受风险时填写原因" value={draft.note} onChange={e=>setDrafts(current=>({...current,[key]:{...draft,note:e.target.value}}))}/>
        <button className="text-button" onClick={()=>onTriage(row.id,draft.status,draft.note)}>保存</button>
        {onHistory&&<button className="text-button" onClick={()=>onHistory(row.id)}>处理历史</button>}
      </div>:<span>只读</span>}</td>}
    </tr>;
  })}</tbody></table>;
}
