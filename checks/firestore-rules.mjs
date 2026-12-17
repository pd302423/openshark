// Run against the local Firestore emulator, never against a live project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseGame } from '../js/pgn.js';
import chess from 'chess.js';
globalThis.Chess = chess.Chess;
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host || !/^(localhost|127\.0\.0\.1):\d+$/.test(host)) throw Error('A local Firestore emulator is required');
const project = 'demo-openshark', base = `http://${host}/v1/projects/${project}/databases/(default)/documents`;
const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const token = (uid, verified = true, provider = 'password') => `${encode({alg:'none',typ:'JWT'})}.${encode({iss:`https://securetoken.google.com/${project}`,aud:project,sub:uid,user_id:uid,iat:1,exp:4102444800,email_verified:verified,firebase:{sign_in_provider:provider}})}.`;
const field = x => typeof x === 'string' ? {stringValue:x} : typeof x === 'boolean' ? {booleanValue:x} : typeof x === 'number' ? {integerValue:String(x)} : {arrayValue:{values:x.map(field)}};
const name = path => `projects/${project}/databases/(default)/documents/${path}`;
const req = async (url, auth, body) => fetch(url, {method:body ? 'POST' : 'GET',headers:{...(auth ? {Authorization:`Bearer ${auth}`} : {}),'Content-Type':'application/json'},...(body ? {body:JSON.stringify(body)} : {})});
const write = (path, fields) => ({update:{name:name(path),fields:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,field(v)]))},updateTransforms:[{fieldPath:'u',setToServerValue:'REQUEST_TIME'}]});
const commit = (auth, writes) => req(base+':commit',auth,{writes});
const ok = async (promise, expected) => { const r = await promise; assert.equal(r.ok, expected, `${r.status}: ${await r.text()}`); };
const alice=token('alice'), bob=token('bob'), unverified=token('alice',false), admin='owner';
const game='users/alice/games/', prefs='users/alice/meta/prefs';

test('verified owners can sync real game IDs, batches, analysis and tombstones', async () => {
 const sample=JSON.parse(readFileSync(new URL('../sample/opera-game.json',import.meta.url),'utf8')).pgn;
 const id=parseGame(sample).id;
 assert.match(id,/^[0-9a-z]{1,7}$/);
 await ok(commit(alice,[write(game+id,{j:JSON.stringify({id,pgn:sample})}),write(game+'legacy-new-id',{j:'{}'}),write(prefs,{me:['Alice','Alice-2']})]),true);
 await ok(req(base+'/'+game+id,alice),true);
 await ok(req(base+'/users/alice/games',alice),true);
 await ok(req(base+'/'+game+id,token('alice',true,'google.com')),true);
 await ok(commit(alice,[write(game+id,{j:JSON.stringify({id,pgn:sample,an:[0]})})]),true);
 await ok(commit(alice,[write(game+id,{del:true})]),true);
 await ok(commit(alice,[{delete:name(game+id)}]),false);
});

test('ownership, schema, timestamp and size are enforced', async () => {
 await ok(req(base+'/'+game+'abc',bob),false);
 await ok(commit(bob,[write(game+'abc',{j:'{}'})]),false);
 await ok(commit(unverified,[write(game+'abc',{j:'{}'})]),false);
 await ok(commit(null,[write(game+'abc',{j:'{}'})]),false);
 await ok(commit(alice,[write(game+'x'.repeat(65),{j:'{}'})]),false);
 await ok(commit(alice,[write(game+'abc',{j:'{}',extra:true})]),false);
 await ok(commit(alice,[write(game+'abc',{j:'x'.repeat(131072)})]),false);
 await ok(commit(alice,[write(game+'abc',{del:false})]),false);
 await ok(commit(alice,[{update:{name:name(game+'abc'),fields:{j:field('{}'),u:{timestampValue:'2020-01-01T00:00:00Z'}}}}]),false);
});

test('preference entries are bounded and legacy data remains updateable', async () => {
 await ok(commit(alice,[write(prefs,{me:Array(20).fill('x'.repeat(128))})]),true);
 await ok(commit(alice,[write(prefs,{me:['Alice',3]})]),false);
 await ok(commit(alice,[write(prefs,{me:['x'.repeat(129)]})]),false);
 await ok(commit(alice,[write(prefs,{me:Array(21).fill('Alice')})]),false);
 await ok(commit(alice,[write(prefs,{me:['Alice'],extra:true})]),false);
 await ok(commit(admin,[write(prefs,{me:['x'.repeat(129)]}),write(game+'legacy-id',{j:'{}'})]),true);
 await ok(commit(alice,[write(prefs,{me:['x'.repeat(129)]}),write(game+'legacy-id',{del:true})]),true);
 await ok(commit(alice,[write(prefs,{me:['valid']})]),true);
});
