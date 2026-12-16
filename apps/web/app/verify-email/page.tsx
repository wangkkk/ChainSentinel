"use client";

import { useEffect, useState } from "react";

export default function VerifyEmailPage() {
  const [state,setState] = useState<"loading"|"success"|"error">("loading");
  const [message,setMessage] = useState("正在验证邮箱…");

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setState("error");
      setMessage("验证链接缺少令牌，请联系管理员重新发送。");
      return;
    }
    fetch("/api/v1/auth/email/verify", {
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify({token}),
      cache:"no-store"
    }).then(async response => {
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message ?? payload.error ?? "验证链接无效或已过期。");
      setState("success");
      setMessage("邮箱验证成功，现在可以登录 ChainSentinel。");
    }).catch(error => {
      setState("error");
      setMessage(error instanceof Error ? error.message : "邮箱验证失败。");
    });
  },[]);

  return <main className="login-screen">
    <section className="login-card">
      <div className="brand"><div className="brand-mark">CS</div><div><strong>ChainSentinel</strong><small>CONTRACT SECURITY</small></div></div>
      <div className="eyebrow">EMAIL VERIFICATION</div>
      <h1>{state === "success" ? "邮箱已验证" : state === "error" ? "验证失败" : "正在验证"}</h1>
      <p role="status">{message}</p>
      <a className="button primary" href="/">返回登录</a>
    </section>
  </main>;
}
