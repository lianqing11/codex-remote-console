#!/usr/bin/env node
const readline = require('node:readline');
if (process.argv[2] === 'models') { console.log('fake-model\tFake model'); process.exit(0); }
if (process.argv[2] === 'usage') { if (process.env.AGY_TEST_USAGE_FAIL_FILE && require('node:fs').existsSync(process.env.AGY_TEST_USAGE_FAIL_FILE)) process.exit(1); console.log(JSON.stringify({status:'SUCCESS',command:{data:{groups:[{name:'Gemini Models',buckets:[{id:'g5',window:'5h',remaining_fraction:0.8,reset_time:'1970-01-01T00:00:00Z'}]}]}}}));process.exit(0); }
const send = x => { const line = JSON.stringify({ jsonrpc: '2.0', ...x })+'\n'; process.stdout.write(line.slice(0, 7)); process.stdout.write(line.slice(7)); };
let prompt, permission, sessionId = 'native-test';
const update = update => send({ method:'session/update', params:{sessionId, update} });
readline.createInterface({input:process.stdin}).on('line', line => {
 const m=JSON.parse(line); const reply = result => send({id:m.id,result});
 if (m.method==='initialize') return reply({protocolVersion:1,agentCapabilities:{loadSession:true}});
 if (m.method==='session/new' || m.method==='session/load') {
  if(m.method==='session/load') update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'REPLAY_MUST_NOT_DUPLICATE'}});
  return reply({sessionId,models:{currentModelId:'fake-model'}});
 }
 if(m.method==='session/set_model' || m.method==='session/set_mode') return reply({});
 if(m.method==='session/prompt') {
  prompt=m.id; const text=m.params.prompt[0].text;
  if(text==='crash') return process.exit(2);
  if(text==='wait') return;
  if(text==='plan') update({sessionUpdate:'plan',entries:[{content:'Inspect the workspace',status:'completed'},{content:'Implement after confirmation',status:'pending'}]});
  if(text==='native-plan') update({sessionUpdate:'tool_call',toolCallId:'steps',name:'update_steps',status:'completed',rawInput:{steps:[{title:'Native step',status:'in_progress'}]}});
  update({sessionUpdate:'usage_update',used:1200,size:10000});
  if(text==='permission') { permission=701; return send({id:permission,method:'session/request_permission',params:{sessionId,toolCall:{toolCallId:'tool1',title:'Write a file'},options:[{optionId:'deny',name:'Deny',kind:'reject_once'},{optionId:'allow',name:'Allow',kind:'allow_once'}]}}); }
  update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'hello '}});
  update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'world'}});
  return reply({stopReason:'end_turn',usage:{inputTokens:1000,outputTokens:200,cachedReadTokens:800,totalTokens:1200}});
 }
 if(m.id===permission && m.result) {
  update({sessionUpdate:'tool_call',toolCallId:'tool1',title:'Write a file',status:'in_progress'});
  update({sessionUpdate:'tool_call_update',toolCallId:'tool1',status:'failed',content:[{type:'content',content:{type:'text',text:JSON.stringify(m.result)}}]});
  return send({id:prompt,result:{stopReason:'end_turn'}});
 }
 if(m.method==='session/cancel') return send({id:prompt,result:{stopReason:'cancelled'}});
});
