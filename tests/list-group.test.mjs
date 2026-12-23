import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('跨组移动保留元数据，批量冲突回滚，支持整批撤销及重做',async t=>{
  const portProbe=createServer().listen(0,'127.0.0.1');
  await once(portProbe,'listening'); const port=portProbe.address().port;
  await new Promise(resolve=>portProbe.close(resolve));
  const data=await mkdtemp(join(tmpdir(),'list-group-'));
  const server=spawn(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{
    env:{...process.env,BOARD_DATA_DIR:data,BOARD_LOCAL_MODE:'0',BOARD_EMPTY:'1',BOARD_PORT:String(port)},
    stdio:['ignore','pipe','inherit']});
  t.after(async()=>{if(server.exitCode===null){const done=once(server,'exit');server.kill();await done;}await rm(data,{recursive:true,force:true});});
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server unavailable')})]);
  const call=async(path,body,status=200)=>{
    const res=await fetch('http://127.0.0.1:'+port+'/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const result=await res.json(); assert.equal(res.status,status,JSON.stringify(result));return result;
  };
  const project='WeMol-DataCore', target={project,release:'稳定版'};
  const create=async(tags,title)=>(await call('tasks',{title,project,tags,description:'保留说明',stage:'进行中'},201)).task;
  const a=await create(['业务','新特性版本'],'示例 A'), b=await create(['新特性版本','稳定版','业务'],'示例 B');
  const refs=tasks=>tasks.map(({id,revision})=>({id,revision}));
  const initial=refs([a,b]);
  await call('tasks/group',{tasks:[initial[0],{...initial[1],revision:99}],target},409);
  assert.deepEqual((await call('tasks')).tasks.map(x=>x.revision),[0,0]);
  const moved=await call('tasks/group',{tasks:initial,target});
  assert.deepEqual(moved.tasks.map(x=>x.tags),[['稳定版','业务'],['稳定版','新特性版本','业务']]);
  assert.ok(moved.tasks.every(x=>x.stage==='进行中' && x.description==='保留说明'));
  const repeat=await call('tasks/group',{tasks:refs(moved.tasks),target});
  assert.equal(repeat.history.length,0);
  const reverse=({tasks,history})=>call('tasks/history/reverse',{entries:history.map(h=>({taskId:h.taskId,entryId:h.id,revision:tasks.find(x=>x.id===h.taskId).revision}))});
  const undone=await reverse(moved); assert.deepEqual(undone.tasks.map(x=>x.tags),[a.tags,b.tags]);
  const redone=await reverse(undone); assert.deepEqual(redone.tasks.map(x=>x.tags),moved.tasks.map(x=>x.tags));
  await call('tasks/group',{tasks:refs(redone.tasks),target:{project,release:'未分类'}},400);
  const privateTarget={project:'私有化部署',customer:'示例 A'};
  await call('tasks/group',{tasks:refs(redone.tasks),target:privateTarget},400);
  const deployed=await call('tasks/group',{tasks:refs(redone.tasks),target:{...privateTarget,product:'DataCore'}});
  const extra=(await call('tasks',{...privateTarget,title:'示例 C',product:'Copilot',stage:'已完成',tags:['交接','文档']},201)).task;
  const original=[...deployed.tasks,extra];
  const personal={...privateTarget,customer:'自己'};
  const renamed=await call('tasks/group',{tasks:refs(original),target:personal});
  assert.deepEqual(renamed.history.map(entry=>entry.changes),original.map(()=>[
    {field:'customer',before:privateTarget.customer,after:personal.customer}
  ]));
  const content=({revision,updated,...rest})=>rest;
  assert.deepEqual(renamed.tasks.map(content),original.map(task=>({...content(task),customer:'自己'})));
  const restored=await reverse(renamed);
  assert.deepEqual(restored.tasks.map(content),original.map(content));
  assert.deepEqual((await reverse(restored)).tasks.map(content),renamed.tasks.map(content));
  const latest=(await call('tasks')).tasks;
  const archived=(await call('tasks/archive',{tasks:refs([latest[2]]),archived:true})).tasks[0];
  await call('tasks/group',{tasks:refs([latest[0],archived]),target:privateTarget},409);
  assert.equal((await call('tasks')).tasks[0].customer,'自己');
  const other=await call('tasks/group',{tasks:refs(latest.slice(0,2)),target:{...privateTarget,customer:'示例 B'}});
  assert.ok(other.tasks.every(x=>x.product==='DataCore' && x.customer==='示例 B'));
  const removed=(await call('tasks/deletion',{tasks:refs([other.tasks[1]]),deleted:true})).tasks[0];
  await call('tasks/group',{tasks:refs([other.tasks[0],removed]),target},409);
  assert.equal((await call('tasks')).tasks[0].customer,'示例 B');
});
