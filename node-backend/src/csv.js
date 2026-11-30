import { Router } from 'express';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import crypto from 'node:crypto';
import { authenticate, adminOnly } from './auth.js';
import { getAllStudents, javaRequest } from './java-api.js';
export const csvRouter = Router();
const fields=['id','fullName','isuId','group','dormitoryNumber','roomNumber','moveInDate','isForeign','notes','version','rowVersion'];
const hash = row => crypto.createHash('sha256').update(JSON.stringify({
  id:row.id,version:row.version,fullName:row.fullName,isuId:row.isuId,group:row.group,
  dormitoryNumber:row.dormitoryNumber,roomNumber:row.roomNumber,
  moveInDate:row.moveInDate,isForeign:row.isForeign,notes:row.notes
})).digest('hex');
csvRouter.get('/export',authenticate,adminOnly,async(req,res,next)=>{
  try{
    const rows=await getAllStudents(req.accessToken);
    const csv=stringify(rows.map(s=>({...s,rowVersion:hash(s)})),{header:true,columns:fields});
    res.setHeader('Content-Type','text/csv; charset=utf-8');
    res.setHeader('Content-Disposition','attachment; filename="students.csv"');
    res.send('\uFEFF'+csv);
  }catch(e){next(e);}
});
csvRouter.post('/import',authenticate,adminOnly,async(req,res,next)=>{
  try{
    const raw=typeof req.body?.csv==='string'?req.body.csv:'';
    if(!raw) return res.status(400).json({error:'Send CSV text in JSON field "csv"'});
    if(Buffer.byteLength(raw)>5*1024*1024) return res.status(413).json({error:'CSV exceeds 5 MB'});
    const records=parse(raw.replace(/^\uFEFF/,''),{columns:true,skip_empty_lines:true,trim:true, bom:true});
    const required=['fullName','isuId','group','dormitoryNumber','roomNumber','moveInDate','isForeign'];
    const current=await getAllStudents(req.accessToken);
    const byId=new Map(current.map(s=>[String(s.id),s]));
    const report={created:0,updated:0,conflicts:[],errors:[]};
    const seenIds=new Set();
    for(let i=0;i<records.length;i++){
      const r=records[i], line=i+2;
      try{
        for(const k of required) if(r[k]===undefined||r[k]==='') throw new Error(`Missing ${k}`);
        if (!['true','false'].includes(String(r.isForeign).toLowerCase()))
          throw new Error('isForeign must be true or false');
        const data={fullName:r.fullName,isuId:Number(r.isuId),group:r.group,
          dormitoryNumber:Number(r.dormitoryNumber),roomNumber:Number(r.roomNumber),
          moveInDate:r.moveInDate,isForeign:String(r.isForeign).toLowerCase()==='true',
          notes:r.notes||''};
        if(!Number.isInteger(data.isuId)||!Number.isInteger(data.dormitoryNumber)||!Number.isInteger(data.roomNumber))
          throw new Error('Numeric fields are invalid');
        if(r.id){
          if(seenIds.has(String(r.id))) { report.conflicts.push({line,id:r.id,reason:'Duplicate student id in CSV'}); continue; }
          seenIds.add(String(r.id));
          const live=byId.get(String(r.id));
          if(!live){report.conflicts.push({line,id:r.id,reason:'Student no longer exists'});continue;}
          if(r.version===undefined || Number(r.version)!==Number(live.version) || !r.rowVersion || hash(live)!==r.rowVersion){
            report.conflicts.push({line,id:r.id,reason:'Student changed since CSV export'});continue;
          }
          await javaRequest(`/students/${encodeURIComponent(r.id)}`,req.accessToken,{method:'PUT',headers:{'If-Match':String(r.version)},body:JSON.stringify(data)});
          report.updated++;
        } else {
          await javaRequest('/students',req.accessToken,{method:'POST',body:JSON.stringify(data)});
          report.created++;
        }
      }catch(e){report.errors.push({line,message:e.message,status:e.status||400});}
    }
    res.status(report.conflicts.length||report.errors.length?207:200).json(report);
  }catch(e){next(e);}
});
