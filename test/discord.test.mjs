import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { verifyDiscordSignature, paidDiscordOrderKeyStatus } from '../apps/api/src/discord.js';
import { createD1 } from '../scripts/d1-shim.mjs';

const encoder = new TextEncoder();
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function makeSigningKey() {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { privateKey: pair.privateKey, publicKey: hex(rawPublic) };
}
async function discordRequest(body, pair, timestamp = String(Math.floor(Date.now() / 1000))) {
  const raw = JSON.stringify(body);
  const signature = hex(await crypto.subtle.sign('Ed25519', pair.privateKey, encoder.encode(timestamp + raw)));
  return new Request('https://fox.example/api/discord/interactions', { method: 'POST', headers: {
    'content-type': 'application/json', 'x-signature-ed25519': signature, 'x-signature-timestamp': timestamp,
  }, body: raw });
}
async function stripeSignature(secret, raw, timestamp) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `t=${timestamp},v1=${hex(await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${raw}`)))}`;
}
async function sendStripe(env, invoiceId, eventId) {
  const timestamp = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ id: eventId, type: 'checkout.session.completed', created: timestamp, data: { object: {
    id: 'cs_' + eventId, mode: 'payment', payment_status: 'paid', payment_intent: 'pi_' + eventId,
    amount_total: 5000, metadata: { fox_invoice_id: invoiceId },
  } } });
  const signature = await stripeSignature(env.STRIPE_WEBHOOK_SECRET, body, timestamp);
  return worker.fetch(new Request('https://fox.example/api/stripe/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, body,
  }), env);
}
async function seedDiscordProject(env, publicKey) {
  const at = new Date().toISOString();
  await env.DB.prepare('INSERT INTO leads (id,business_name,email,service_type,source,intake,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind('lead_discord','Test Community','buyer@example.com','discord','intake','{}',at,at).run();
  await env.DB.prepare('INSERT INTO customers (id,lead_id,business_name,email,created_at) VALUES (?,?,?,?,?)')
    .bind('customer_discord','lead_discord','Test Community','buyer@example.com',at).run();
  await env.DB.prepare('INSERT INTO projects (id,lead_id,customer_id,type,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind('project_discord','lead_discord','customer_discord','discord','Discord setup','delivered',at,at).run();
  await env.DB.prepare('INSERT INTO deliverables (id,project_id,path,content,updated_at) VALUES (?,?,?,?,?)')
    .bind('file_plan','project_discord','discord-plan.json',JSON.stringify({ roles:[{name:'Staff',color:1},{name:'Member',color:2}], categories:[{name:'General',channels:[{name:'welcome',readOnly:true},{name:'chat'}]}] }),at).run();
  await env.DB.prepare('INSERT INTO invoices (id,number,project_id,customer_id,kind,amount,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind('invoice_deposit','FD-D-1','project_discord','customer_discord','deposit',5000,'issued',at).run();
  await env.DB.prepare('INSERT INTO invoices (id,number,project_id,customer_id,kind,amount,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind('invoice_final','FD-F-1','project_discord','customer_discord','final',5000,'draft',at).run();
}
function discordEnv(publicKey) {
  const env = {
    DB: createD1().migrate(), STRIPE_MODE:'live', STRIPE_WEBHOOK_SECRET:'whsec_discord_test',
    AUTH_PEPPER:'discord-order-key-pepper-with-32-bytes', DISCORD_BOT_TOKEN:'bot_test',
    DISCORD_APPLICATION_ID:'12345678901234567', DISCORD_PUBLIC_KEY:publicKey,
    OWNER_EMAIL:'owner@example.com', RESEND_API_KEY:'re_test_only', RESEND_FROM:'Fox Digital <auth@example.test>',
    emailCalls:[], discordCalls:[], followupCalls:[], nextDiscordId:0, discordState:{roles:[],channels:[]},
  };
  env.RESEND_FETCH = async (url, init) => {
    const payload=JSON.parse(init.body); env.emailCalls.push({ payload, key:init.headers['Idempotency-Key'] });
    return new Response('{"id":"email_test"}',{status:200});
  };
  env.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    env.discordCalls.push({ path, method:init.method });
    if (init.method === 'GET') return Response.json(path.endsWith('/roles') ? env.discordState.roles : path.endsWith('/channels') ? env.discordState.channels : {});
    env.nextDiscordId++;
    const item={...JSON.parse(init.body),id:'new_' + env.nextDiscordId};
    if (path.endsWith('/roles')) env.discordState.roles.push(item);
    else if (path.endsWith('/channels')) env.discordState.channels.push(item);
    return Response.json(item);
  };
  env.DISCORD_FETCH = async (_url,init) => { env.followupCalls.push(JSON.parse(init.body)); return new Response(null,{status:204}); };
  return env;
}

test('Discord interaction endpoint verifies signatures and answers the validation ping', async () => {
  const pair = await makeSigningKey();
  const env = discordEnv(pair.publicKey);
  const ping = await discordRequest({ type:1 },pair);
  assert.deepEqual(await (await worker.fetch(ping,env)).json(),{type:1});
  const forged = new Request('https://fox.example/api/discord/interactions',{method:'POST',headers:{'content-type':'application/json','x-signature-ed25519':'0'.repeat(128),'x-signature-timestamp':String(Math.floor(Date.now()/1000))},body:'{"type":1}'});
  assert.equal((await worker.fetch(forged,env)).status,401);
  const raw='{}',stamp=String(Math.floor(Date.now()/1000));
  const sig=hex(await crypto.subtle.sign('Ed25519',pair.privateKey,encoder.encode(stamp+raw)));
  assert.equal(await verifyDiscordSignature(raw,sig,stamp,pair.publicKey),true);
  assert.equal(await verifyDiscordSignature(raw,sig,String(Number(stamp)-301),pair.publicKey),false);
});

test('paid Discord order receives one key only after final payment; command binds it once to an authorised guild', async () => {
  const pair=await makeSigningKey();
  const env=discordEnv(pair.publicKey);
  await seedDiscordProject(env,pair.publicKey);
  const manyChannels = Array.from({length:25},(_,i)=>({name:'topic-'+String(i+1).padStart(2,'0')}));
  await env.DB.prepare("UPDATE deliverables SET content=? WHERE project_id='project_discord' AND path='discord-plan.json'")
    .bind(JSON.stringify({roles:[{name:'Staff',color:1},{name:'Member',color:2}],categories:[{name:'General',channels:manyChannels}]})).run();
  assert.equal((await sendStripe(env,'invoice_deposit','evt_deposit')).status,200);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM discord_order_keys').first()).n,0,'a deposit alone is not a paid order');
  await env.DB.prepare("UPDATE invoices SET status='issued' WHERE id='invoice_final'").run();
  assert.equal((await sendStripe(env,'invoice_final','evt_final')).status,200);
  assert.equal((await sendStripe(env,'invoice_final','evt_final')).status,200);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM discord_order_keys').first()).n,1,'duplicate webhook does not issue a second key');
  const buyerEmail=env.emailCalls.find((call)=>call.payload.to[0]==='buyer@example.com');
  assert.ok(buyerEmail);
  assert.match(buyerEmail.key,/^discord-order-key\//);
  assert.match(buyerEmail.payload.text,/oauth2\/authorize/);
  const key=buyerEmail.payload.text.match(/one-time order key: ([a-f0-9]{48})/i)?.[1];
  assert.ok(key,'email contains a 24-byte random key');
  const stored=await env.DB.prepare('SELECT key_hash,email_status FROM discord_order_keys').first();
  assert.equal(stored.email_status,'sent');
  assert.notEqual(stored.key_hash,key,'only a keyed hash is stored');
  assert.deepEqual(await paidDiscordOrderKeyStatus(env,'project_discord').then((x)=>x.paid),true);

  const forbidden=await worker.fetch(new Request('https://fox.example/api/projects/project_discord'),env);
  assert.equal(forbidden.status,401,'owner key management stays behind owner sign-in');

  const interaction={id:'123456789012345678',application_id:env.DISCORD_APPLICATION_ID,token:'interaction_token',type:2,guild_id:'234567890123456789',member:{permissions:'0',user:{id:'345678901234567890'}},data:{name:'foxsetup',options:[{name:'key',type:3,value:key}]}};
  const denied=await worker.fetch(await discordRequest(interaction,pair),env);
  assert.equal((await denied.json()).data.flags,64);
  assert.equal((await env.DB.prepare('SELECT consumed_at FROM discord_order_keys').first()).consumed_at,null);

  interaction.id='123456789012345679'; interaction.member.permissions='32';
  const background=[];
  const accepted=await worker.fetch(await discordRequest(interaction,pair),env,{waitUntil:(promise)=>background.push(promise)});
  assert.deepEqual(await accepted.json(),{type:5,data:{flags:64}});
  await Promise.all(background);
  let used=await env.DB.prepare('SELECT consumed_at,guild_id,used_by_user_id FROM discord_order_keys').first();
  assert.equal(used.consumed_at,null,'a partial setup leaves the key usable');
  assert.equal(used.guild_id,interaction.guild_id,'the first attempt binds the key to its server');
  const firstAttempt=await env.DB.prepare('SELECT status,detail FROM discord_interactions WHERE interaction_id=?').bind(interaction.id).first();
  assert.equal(firstAttempt.status,'partial',firstAttempt.detail);
  const otherServer={...interaction,id:'123456789012345680',guild_id:'234567890123456780'};
  const wrongGuildBackground=[];
  const wrongGuild=await worker.fetch(await discordRequest(otherServer,pair),env,{waitUntil:(promise)=>wrongGuildBackground.push(promise)});
  assert.equal((await wrongGuild.json()).type,5,'signed commands are deferred before D1 checks');
  await Promise.all(wrongGuildBackground);
  assert.match(env.followupCalls.at(-1).content,/bound to a different server/,'partial keys cannot be moved to another server');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM discord_interactions').first()).n,1);
  interaction.id='123456789012345681';
  const retryBackground=[];
  const retry=await worker.fetch(await discordRequest(interaction,pair),env,{waitUntil:(promise)=>retryBackground.push(promise)});
  assert.deepEqual(await retry.json(),{type:5,data:{flags:64}});
  await Promise.all(retryBackground);
  used=await env.DB.prepare('SELECT consumed_at,guild_id,used_by_user_id FROM discord_order_keys').first();
  assert.ok(used.consumed_at);
  assert.equal(used.guild_id,interaction.guild_id);
  assert.equal(used.used_by_user_id,interaction.member.user.id);
  assert.equal((await env.DB.prepare('SELECT status FROM discord_interactions WHERE interaction_id=?').bind(interaction.id).first()).status,'done');
  assert.equal((await env.DB.prepare("SELECT guild_id FROM projects WHERE id='project_discord'").first()).guild_id,interaction.guild_id);
  assert.ok(env.discordCalls.filter((c)=>c.method==='POST').length>0);
  const callsBeforeReplay=env.discordCalls.length;
  const replayBackground=[];
  const duplicate=await worker.fetch(await discordRequest(interaction,pair),env,{waitUntil:(promise)=>replayBackground.push(promise)});
  assert.equal((await duplicate.json()).type,5,'replayed signed commands are deferred and rejected in the background');
  await Promise.all(replayBackground);
  assert.match(env.followupCalls.at(-1).content,/already used/);
  assert.equal(env.discordCalls.length,callsBeforeReplay,'a replay does not change the guild');
});

