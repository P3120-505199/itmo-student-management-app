import { Router } from 'express';
import { pool } from './db.js';
import { authenticate, adminOnly } from './auth.js';
export const auditRouter = Router();
auditRouter.get('/', authenticate, adminOnly, async (req,res,next) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit)||50,1),200);
    const offset = Math.max(Number(req.query.offset)||0,0);
    const values=[]; let where='';
    if (req.query.studentId) { values.push(req.query.studentId); where=`WHERE student_id=$${values.length}`; }
    values.push(limit,offset);
    const q=await pool.query(`SELECT id,event_id,student_id,actor,action,old_data,new_data,created_at
      FROM audit_log ${where} ORDER BY created_at DESC LIMIT $${values.length-1} OFFSET $${values.length}`,values);
    res.json({items:q.rows,limit,offset});
  } catch(e){next(e);}
});
