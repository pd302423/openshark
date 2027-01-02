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
const field = x => x === null ? {nullValue:null} : typeof x === 'string' ? {stringValue:x} : typeof x === 'boolean' ? {booleanValue:x} : typeof x === 'number' ? {integerValue:String(x)} : Array.isArray(x) ? {arrayValue:{values:x.map(field)}} : x;
const name = path => `projects/${project}/databases/(default)/documents/${path}`;
const req = async (url, auth, body) => fetch(url, {method:body ? 'POST' : 'GET',headers:{...(auth ? {Authorization:`Bearer ${auth}`} : {}),'Content-Type':'application/json'},...(body ? {body:JSON.stringify(body)} : {})});
const write = (path, fields) => ({update:{name:name(path),fields:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,field(v)]))},updateTransforms:[{fieldPath:'u',setToServerValue:'REQUEST_TIME'}]});
const setAt = (path, fields, serverTimes = []) => ({update:{name:name(path),fields:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,field(v)]))},...(serverTimes.length ? {updateTransforms:serverTimes.map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}))} : {})});
const patchAt = (path, fields, serverTimes = []) => ({...setAt(path, fields, serverTimes), updateMask:{fieldPaths:Object.keys(fields)}});
const commit = (auth, writes) => req(base+':commit',auth,{writes});
const ok = async (promise, expected) => { const r = await promise; assert.equal(r.ok, expected, `${r.status}: ${await r.text()}`); };
const alice=token('alice'), bob=token('bob'), carol=token('carol'), unverified=token('alice',false), admin='owner';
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

test('mutual opt-in completed-game sharing and revocation are enforced', async () => {
 const codeA = 'a'.repeat(32), codeB = 'b'.repeat(32), codeC = 'c'.repeat(32), fid = 'f_ab';
 await ok(commit(alice,[
   setAt('friendCodes/'+codeA,{uid:'alice',label:'Alice'},['createdAt']),
   setAt('users/alice/meta/social',{code:codeA,label:'Alice'},['createdAt']),
 ]), true);
 await ok(commit(bob,[
   setAt('friendCodes/'+codeB,{uid:'bob',label:'Bob'},['createdAt']),
   setAt('users/bob/meta/social',{code:codeB,label:'Bob'},['createdAt']),
 ]), true);
 await ok(commit(carol,[
   setAt('friendCodes/'+codeC,{uid:'carol',label:'Carol'},['createdAt']),
   setAt('users/carol/meta/social',{code:codeC,label:'Carol'},['createdAt']),
 ]), true);
 // Pending request then accept
 await ok(commit(alice,[setAt('friendships/'+fid,{from:'alice',to:'bob',code:codeB,fromLabel:'Alice',toLabel:'Bob',status:'pending'},['createdAt','updatedAt'])]), true);
 await ok(commit(bob,[patchAt('friendships/'+fid,{status:'accepted'},['updatedAt'])]), true);
 // Alice enables sharing and writes a stripped game + Bob reader link
 const sharedPgn = '[White "Alice"]\n[Black "Bob"]\n[Date "2026.01.01"]\n[Result "1-0"]\n\n1. e4 e5 1-0';
 await ok(commit(alice,[
   setAt('sharedLibraries/alice',{enabled:true},['updatedAt']),
   setAt('sharedLibraries/alice/games/g1',{pgn:sharedPgn,result:'1-0',date:'2026.01.01'},['updatedAt']),
   setAt('sharedLibraries/alice/readers/bob',{friendshipId:fid},['updatedAt']),
 ]), true);
 // Private analysis fields rejected in shared library
 await ok(commit(alice,[setAt('sharedLibraries/alice/games/g2',{pgn:sharedPgn,result:'1-0',date:'2026.01.01',an:'[]'},['updatedAt'])]), false);
 // Bob cannot read before opting in himself
 await ok(req(base+'/sharedLibraries/alice/games/g1', bob), false);
 await ok(req(base+'/sharedLibraries/alice/games', bob), false);
 // Bob opts in -> mutual read allowed, private users/alice/games still denied, Carol still denied
 await ok(commit(bob,[setAt('sharedLibraries/bob',{enabled:true},['updatedAt'])]), true);
 await ok(req(base+'/sharedLibraries/alice/games/g1', bob), true);
 await ok(req(base+'/sharedLibraries/alice/games', bob), true);
 await ok(req(base+'/sharedLibraries/alice/games/g1', carol), false);
 await ok(req(base+'/'+game+'abc', bob), false);
 // Alice disables sharing -> immediately revoked
 await ok(commit(alice,[setAt('sharedLibraries/alice',{enabled:false},['updatedAt'])]), true);
 await ok(req(base+'/sharedLibraries/alice/games/g1', bob), false);
 // Re-enable and remove friendship -> immediately revoked
 await ok(commit(alice,[setAt('sharedLibraries/alice',{enabled:true},['updatedAt'])]), true);
 await ok(req(base+'/sharedLibraries/alice/games/g1', bob), true);
 await ok(commit(bob,[patchAt('friendships/'+fid,{status:'removed'},['updatedAt'])]), true);
 await ok(req(base+'/sharedLibraries/alice/games/g1', bob), false);
});

test('friend matches allow untimed and timed 10+0 fields with clock guards', async () => {
 const codeA = '1'.repeat(32), codeB = '2'.repeat(32), fid = 'f_match';
 await ok(commit(admin,[
   setAt('friendCodes/'+codeA,{uid:'alice',label:'Alice'},['createdAt']),
   setAt('friendCodes/'+codeB,{uid:'bob',label:'Bob'},['createdAt']),
   setAt('friendships/'+fid,{from:'alice',to:'bob',code:codeB,fromLabel:'Alice',toLabel:'Bob',status:'accepted'},['createdAt','updatedAt']),
 ]), true);
 const baseMatch = {friendshipId:fid,white:'alice',black:'bob',whiteLabel:'Alice',blackLabel:'Bob',state:'pending',moves:[],turn:'w',version:0,result:null,reason:null,drawOffer:null};
 // Timed 10+0 create + reject invalid initial ms
 await ok(commit(alice,[setAt('matches/m_bad',{...baseMatch,timeControl:'10+0',whiteMs:100,blackMs:600000,clockStartedAt:null},['createdAt','updatedAt'])]), false);
 await ok(commit(alice,[setAt('matches/m_timed',{...baseMatch,timeControl:'10+0',whiteMs:600000,blackMs:600000,clockStartedAt:null},['createdAt','updatedAt'])]), true);
 // Accept must set clockStartedAt to server request time
 await ok(commit(bob,[patchAt('matches/m_timed',{state:'active',version:1},['updatedAt'])]), false);
 await ok(commit(bob,[patchAt('matches/m_timed',{state:'active',version:1},['clockStartedAt','updatedAt'])]), true);
 // White moves, deducting time and resetting clockStartedAt; cannot raise clock balance
 await ok(commit(alice,[patchAt('matches/m_timed',{whiteMs:600001,moves:['e2e4'],turn:'b',version:2},['clockStartedAt','updatedAt'])]), false);
 await ok(commit(alice,[patchAt('matches/m_timed',{whiteMs:595000,moves:['e2e4'],turn:'b',version:2},['clockStartedAt','updatedAt'])]), true);
 // Premature timeout claim rejected
 await ok(commit(alice,[patchAt('matches/m_timed',{state:'completed',reason:'timeout',result:'w',version:3},['updatedAt'])]), false);
 // Untimed match create + move
 await ok(commit(alice,[setAt('matches/m_untimed',{...baseMatch,timeControl:'untimed',whiteMs:null,blackMs:null,clockStartedAt:null},['createdAt','updatedAt'])]), true);
 await ok(commit(bob,[patchAt('matches/m_untimed',{state:'active',version:1},['updatedAt'])]), true);
 await ok(commit(alice,[patchAt('matches/m_untimed',{moves:['e2e4'],turn:'b',version:2},['updatedAt'])]), true);
});
