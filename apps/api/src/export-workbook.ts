import { db } from "./database.js";
import { buildXlsx } from "./xlsx-export.js";

export async function buildContractsWorkbook(chainId: number | null, maxRowsPerSheet = 10000): Promise<Buffer> {
  const [totals, contracts, deployments, findings, scans] = await Promise.all([
    db.query("SELECT (SELECT COUNT(*)::int FROM contracts WHERE ($1::bigint IS NULL OR chain_id=$1)) AS contracts, (SELECT COUNT(*)::int FROM contract_deployments WHERE ($1::bigint IS NULL OR chain_id=$1)) AS deployments, (SELECT COUNT(*)::int FROM vulnerabilities v JOIN contracts ct ON ct.id=v.contract_id WHERE ($1::bigint IS NULL OR ct.chain_id=$1)) AS findings, (SELECT COUNT(*)::int FROM scan_tasks st JOIN contracts ct ON ct.id=st.contract_id WHERE ($1::bigint IS NULL OR ct.chain_id=$1)) AS scans", [chainId]),
    db.query("SELECT chain_id,TRIM(address) AS address,is_verified,first_seen_at FROM contracts WHERE ($1::bigint IS NULL OR chain_id=$1) ORDER BY first_seen_at DESC LIMIT $2", [chainId,maxRowsPerSheet]),
    db.query("SELECT chain_id,TRIM(address) AS address,creator_address,transaction_hash,block_number,creation_method,created_at FROM contract_deployments WHERE ($1::bigint IS NULL OR chain_id=$1) ORDER BY block_number DESC LIMIT $2", [chainId,maxRowsPerSheet]),
    db.query("SELECT c.chain_id,TRIM(c.address) AS address,v.severity,v.category,v.title,v.status,v.source_path,v.source_line FROM vulnerabilities v JOIN contracts c ON c.id=v.contract_id WHERE ($1::bigint IS NULL OR c.chain_id=$1) ORDER BY v.first_detected_at DESC LIMIT $2", [chainId,maxRowsPerSheet]),
    db.query("SELECT c.chain_id,TRIM(c.address) AS address,st.id,st.status,st.reason,st.created_at,st.finished_at FROM scan_tasks st JOIN contracts c ON c.id=st.contract_id WHERE ($1::bigint IS NULL OR c.chain_id=$1) ORDER BY st.created_at DESC LIMIT $2", [chainId,maxRowsPerSheet])
  ]);
  const sheets = [
    { name: "概览", rows: [["指标","数量"],["合约",totals.rows[0].contracts],["部署记录",totals.rows[0].deployments],["漏洞记录",totals.rows[0].findings],["扫描任务",totals.rows[0].scans]] },
    { name: "合约档案", rows: [["链 ID","合约地址","源码已验证","首次发现"], ...contracts.rows.map((r) => [r.chain_id,r.address,r.is_verified,String(r.first_seen_at ?? "")])] },
    { name: "部署记录", rows: [["链 ID","合约地址","创建者","交易哈希","区块","创建方式","记录时间"], ...deployments.rows.map((r) => [r.chain_id,r.address,r.creator_address,r.transaction_hash,r.block_number,r.creation_method,String(r.created_at ?? "")])] },
    { name: "漏洞记录", rows: [["链 ID","合约地址","严重程度","类别","标题","状态","源码文件","行号"], ...findings.rows.map((r) => [r.chain_id,r.address,r.severity,r.category,r.title,r.status,r.source_path,r.source_line])] },
    { name: "扫描历史", rows: [["链 ID","合约地址","任务 ID","状态","原因","创建时间","结束时间"], ...scans.rows.map((r) => [r.chain_id,r.address,r.id,r.status,r.reason,String(r.created_at ?? ""),String(r.finished_at ?? "")])] }
  ];
  return buildXlsx(sheets,maxRowsPerSheet);
}
