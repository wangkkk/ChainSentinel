import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { config } from "./config.js";
import { closeDatabase, db, migrate } from "./database.js";

interface FuzzJob { taskId: string }
const connection = new Redis(config.REDIS_URL,{maxRetriesPerRequest:null,enableReadyCheck:true});
await migrate();

const worker = new Worker<FuzzJob>(config.FUZZ_QUEUE_NAME,async (job) => {
  await db.query("DELETE FROM fuzz_tasks WHERE expires_at<=NOW() AND status IN ('completed','failed','blocked')");
  const taskResult=await db.query("SELECT request,status FROM fuzz_tasks WHERE id=$1 AND expires_at>NOW()",[job.data.taskId]);
  if (!taskResult.rowCount) throw new Error("Fuzz task not found: "+job.data.taskId);
  if (["completed","blocked"].includes(taskResult.rows[0].status)) return;
  const claimed=await db.query(
    "UPDATE fuzz_tasks SET status='running',started_at=COALESCE(started_at,NOW()),finished_at=NULL,error=NULL WHERE id=$1 AND status IN ('queued','running','failed')",
    [job.data.taskId]
  );
  if (!claimed.rowCount) return;
  try {
    const response=await fetch(config.SCANNER_URL+"/api/v1/fuzz/run",{
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify(taskResult.rows[0].request),
      signal:AbortSignal.timeout(config.FUZZ_TASK_TIMEOUT_SECONDS*1000)
    });
    if (!response.ok) throw new Error("Fuzz scanner returned HTTP "+response.status);
    const result=await response.json() as {status?:string;message?:string;engines?:unknown[];findings?:unknown[]};
    const status=result.status === "completed" ? "completed" : result.status === "blocked" ? "blocked" : "failed";
    await db.query(
      "UPDATE fuzz_tasks SET status=$2,results=$3::jsonb,error=$4,finished_at=NOW() WHERE id=$1",
      [job.data.taskId,status,JSON.stringify(result),result.message ?? null]
    );
    if (status === "failed") return;
  } catch(error) {
    const message=error instanceof Error ? error.message : String(error);
    await db.query("UPDATE fuzz_tasks SET status='failed',error=$2,finished_at=NOW() WHERE id=$1",
      [job.data.taskId,message.slice(0,4000)]);
    throw error;
  }
},{connection,concurrency:1});

worker.on("completed",job=>console.info("Fuzz task completed",job.id));
worker.on("failed",(job,error)=>console.error("Fuzz task failed",job?.id,error.message));

async function shutdown():Promise<void>{
  await worker.close();
  await connection.quit();
  await closeDatabase();
  process.exit(0);
}
process.once("SIGINT",()=>void shutdown());
process.once("SIGTERM",()=>void shutdown());
