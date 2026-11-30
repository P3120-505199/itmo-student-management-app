import { pool } from './db.js';
import { config } from './config.js';
import { appendAuditEvent } from '../../realtime/src/audit/service.js';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function startOutboxWorker(realtime){
  let stopped=false;
  async function run(){
    while(!stopped){
      let client;
      try{
        client=await pool.connect();
        await client.query('BEGIN');
        const q=await client.query(`SELECT id,aggregate_id,event_type,payload,actor,created_at
          FROM outbox_events WHERE processed_at IS NULL
          ORDER BY created_at LIMIT 25 FOR UPDATE SKIP LOCKED`);
        for(const event of q.rows){
          await client.query('SAVEPOINT one_event');
          try{
            const data=event.payload||{};
            await appendAuditEvent({
              eventId: String(event.id), type: event.event_type,
              occurredAt: event.created_at ? new Date(event.created_at).toISOString() : new Date().toISOString(),
              actor: event.actor || 'unknown',
              student: data.newData || data.oldData || data.student || null
            });
            // Keep the original Lab 5 audit table populated for backward compatibility;
            // the Lab 6 API reads the durable JSONL journal instead.
            await client.query(`INSERT INTO audit_log(event_id,student_id,actor,action,old_data,new_data)
              VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb) ON CONFLICT(event_id) DO NOTHING`,
              [event.id,Number(event.aggregate_id)||null,event.actor||'unknown',event.event_type,
                data.oldData?JSON.stringify(data.oldData):null,
                data.newData?JSON.stringify(data.newData):JSON.stringify(data.student||data)]);
            realtime.broadcast({eventId:event.id,type:event.event_type,studentId:event.aggregate_id,
              actor:event.actor,occurredAt:new Date().toISOString(),data});
            await client.query(`INSERT INTO event_deliveries(event_id,consumer) VALUES($1,'node')
              ON CONFLICT DO NOTHING`,[event.id]);
            await client.query('UPDATE outbox_events SET processed_at=now(),attempts=attempts+1,last_error=NULL WHERE id=$1',[event.id]);
          }catch(err){
            await client.query('ROLLBACK TO SAVEPOINT one_event');
            await client.query('UPDATE outbox_events SET attempts=attempts+1,last_error=$2 WHERE id=$1',[event.id,String(err).slice(0,2000)]);
          }
          await client.query('RELEASE SAVEPOINT one_event');
        }
        await client.query('COMMIT');
        client.release(); client=null;
      }catch(err){
        if(client){try{await client.query('ROLLBACK');}catch{} client.release(); client=null;}
        console.error('Outbox worker error:',err.message);
      }
      await sleep(config.outboxPollMs);
    }
  }
  run();
  return ()=>{stopped=true;};
}
