// Optional friends: only explicit invitations, mutual library opt-in, and individually shared games.
import { sync } from './sync.js';
import { bus, toast } from './util.js';
import { inviteMatch, mountMatches } from './match.js';
import { mountFriendLibrary, showFriendLibrary } from './friend-library.js';
import { parseGame } from './pgn.js';

const el = (tag, text, cls) => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
const button = (text, fn, cls = '') => { const b = el('button', text, cls); b.type = 'button'; b.onclick = () => Promise.resolve().then(fn).catch(e => toast(e.message || 'Could not complete that action.', 4500)); return b; };
let stop = [], openShared = () => {}, games = () => [];
const clear = () => { for (const f of stop) f(); stop = []; };
export const friends = {
  init({ open, getGames }) { openShared = open; games = getGames; },
  hide: clear,
  async show() {
    clear(); const root = document.querySelector('#friendsBody');
    const head = el('div', '', 'vh'); head.append(el('h1','Friends'));
    root.replaceChildren(head, el('p','Connect with a private friend code. Games stay private unless you share one or both friends opt in to completed-library sharing.','mu'));
    let ctx;
    if (!sync.available) {
      const card = el('section', '', 'friend-card');
      card.append(
        el('h2', 'Friends need cloud sync'),
        el('p', 'Friend codes, requests, mutual completed-library sharing, and casual friend matches require Firebase sync, which is not configured on this local offline copy. They are active on the deployed site once published with the updated Firestore rules.', 'mu'),
      );
      root.append(card);
      return;
    }
    try { ctx = await sync.socialContext(); } catch {
      const card = el('section', '', 'friend-card');
      card.append(el('h2','Sign in to connect'), el('p','Friends, completed-library sharing, and casual friend matches need a verified account with cloud sync enabled.','mu'));
      const btn = button('Sign in', () => bus.emit('open-auth', { reason: 'Sign in to add friends, share completed games, and play matches.' }), 'pri');
      card.append(btn);
      root.append(card);
      return;
    }
    const { FS, db, uid } = ctx;
    const codeBox = el('section','', 'friend-card'), libBox = el('div'), list = el('section','', 'friend-card'), matches = el('section','', 'friend-card');
    root.append(codeBox, list, libBox, matches);
    const social = FS.doc(db,'users',uid,'meta','social');
    const snap = await FS.getDoc(social);
    let code = snap.exists() ? snap.data().code : '', label = snap.exists() ? snap.data().label : '';
    const validLabel = value => /^[A-Za-z0-9 _.-]{1,32}$/.test(value);
    if (!code) {
      const nickname = el('input'); nickname.type = 'text'; nickname.placeholder = 'Choose a nickname'; nickname.setAttribute('aria-label','Nickname shared with friends'); nickname.maxLength = 32;
      const row = el('div', '', 'friend-inline');
      row.append(nickname, button('Create friend code', async () => {
        const label = nickname.value.trim(); if (!validLabel(label)) throw Error('Use 1–32 letters, numbers, spaces, dots, underscores or hyphens for your nickname.');
        const value = crypto.randomUUID().replaceAll('-',''); const batch = FS.writeBatch(db), t = FS.serverTimestamp();
        batch.set(FS.doc(db,'friendCodes',value), { uid, label, createdAt:t }); batch.set(social,{ code:value, label, createdAt:t }); await batch.commit(); toast('Friend code created.'); await this.show();
      }, 'pri'));
      codeBox.append(el('h2','Your friend code'), el('p','Choose a nickname to share with friends. Do not use an email address.','mu'), row);
    } else {
      const codeRow = el('div', '', 'friend-inline');
      codeRow.append(el('p', label + ' · ' + code,'friend-code'), button('Copy code',async()=>{ await navigator.clipboard.writeText(code); toast('Friend code copied.'); }));
      codeBox.append(el('h2','Your friend code'), codeRow, el('p','Share this code only with someone you want to connect with.','mu sm'));
    }
    const input = el('input'); input.type = 'text'; input.placeholder = 'Paste a friend code'; input.setAttribute('aria-label','Friend code'); input.maxLength = 32;
    const addRow = el('div', '', 'friend-inline');
    addRow.append(input, button('Send request', async () => {
      if (!code || !validLabel(label)) throw Error('Create your friend code and nickname first.');
      const value = input.value.trim().toLowerCase(); if (!/^[a-f0-9]{32}$/.test(value)) throw Error('Enter a valid 32-character friend code.');
      const target = await FS.getDoc(FS.doc(db,'friendCodes',value)); if (!target.exists() || target.data().uid === uid) throw Error('That friend code is unavailable.');
      const ref = FS.doc(FS.collection(db,'friendships')), t = FS.serverTimestamp();
      await FS.setDoc(ref,{ from:uid, to:target.data().uid, code:value, fromLabel:label, toLabel:target.data().label, status:'pending', createdAt:t, updatedAt:t }); input.value = ''; toast('Friend request sent.');
    }, 'pri'));
    codeBox.append(addRow);
    const listHead = el('div', '', 'friend-head');
    const tcWrap = el('label', 'Match pace', 'friend-tc');
    const tcSelect = el('select'); tcSelect.setAttribute('aria-label', 'Default time control for new friend matches');
    tcSelect.append(new Option('Untimed', 'untimed'), new Option('10+0 rapid', '10+0'));
    tcWrap.append(tcSelect);
    listHead.append(el('h2','Requests and friends'), tcWrap);
    list.append(listHead); const rows = el('div'); list.append(rows);
    const parts = [[],[]];
    const paint = () => {
      rows.replaceChildren(); const docs = [...new Map(parts.flat().map(d => [d.id,d])).values()];
      if (!docs.length) rows.append(el('p','No friends or requests yet.','mu'));
      for (const d of docs) {
        const row = el('div','', 'friend-row'), other = d.from === uid ? d.to : d.from;
        const theirLabel = d.from === uid ? d.toLabel : d.fromLabel, myLabel = d.from === uid ? d.fromLabel : d.toLabel;
        const who = el('div', '', 'friend-who');
        who.append(el('strong', (theirLabel || 'Friend') + ' · ' + d.id.slice(-4)), el('span', d.status === 'accepted' ? 'Connected' : d.status === 'pending' ? (d.to === uid ? 'Incoming request' : 'Request sent') : d.status, 'friend-badge'));
        row.append(who);
        const acts = el('div', '', 'friend-acts');
        const update = async status => {
          await FS.updateDoc(FS.doc(db,'friendships',d.id),{ status, updatedAt:FS.serverTimestamp() });
          if (status === 'accepted' || status === 'removed') bus.emit('friends-changed');
        };
        if (d.status === 'pending' && d.to === uid) acts.append(button('Accept',()=>update('accepted'),'pri'),button('Decline',()=>update('declined')));
        if (d.status === 'pending' && d.from === uid) acts.append(button('Cancel',()=>update('cancelled')));
        if (d.status === 'accepted') {
          acts.append(
            button('Play',()=>inviteMatch(d.id,other,myLabel,theirLabel,tcSelect.value),'pri'),
            button('Shared library',()=>showFriendLibrary(ctx,other,d.id,openShared)),
            button('Share game',()=>sharePicker(ctx,d.id)),
            button('Shared games',()=>showShares(ctx,d.id)),
            button('Remove',()=>{ if(confirm('Remove this friend? Shared games will no longer be available.')) return update('removed'); },'danger')
          );
        }
        row.append(acts);
        rows.append(row);
      }
    };
    for (const [i,field] of ['from','to'].entries()) {
      const q = FS.query(FS.collection(db,'friendships'),FS.where(field,'==',uid),FS.where('status','in',['pending','accepted']),FS.limit(30));
      stop.push(FS.onSnapshot(q,s => { parts[i] = s.docs.map(x => ({ id:x.id,...x.data() })); paint(); },()=>rows.replaceChildren(el('p','Could not load friends. Try again.','mu'))));
    }
    await mountFriendLibrary(libBox, ctx, games);
    stop.push(await mountMatches(matches));
  }
};
async function sharePicker({ FS, db, uid }, friendshipId) {
  const list = games().filter(g => g.result && ['1-0','0-1','1/2-1/2'].includes(g.result) && g.pgn).slice(0,100);
  const dialog = el('dialog'), box = el('div','', 'friend-dialog'); box.append(el('h2','Share a completed game'));
  if (!list.length) box.append(el('p','No completed saved games are available.'));
  for (const g of list) box.append(button((g.white || 'White') + ' vs ' + (g.black || 'Black') + (g.date ? ' · ' + g.date : ''), async () => {
    await FS.setDoc(FS.doc(db,'friendships',friendshipId,'shares',g.id + '-' + uid),{ owner:uid, pgn:g.pgn, result:g.result, sharedAt:FS.serverTimestamp() }); dialog.close(); toast('Game shared.');
  }));
  box.append(button('Close',()=>dialog.close())); dialog.append(box); document.body.append(dialog); dialog.addEventListener('close',()=>dialog.remove(),{once:true}); dialog.showModal();
}
async function showShares({ FS, db, uid }, friendshipId) {
  const dialog = el('dialog'), box = el('div','', 'friend-dialog'); box.append(el('h2','Shared games'));
  const snap = await FS.getDocs(FS.query(FS.collection(db,'friendships',friendshipId,'shares'),FS.limit(50)));
  if (snap.empty) box.append(el('p','No shared games.'));
  for (const d of snap.docs) {
    const data = d.data(); let label = 'Shared game'; try { const g = parseGame(data.pgn); label = (g.H.White || 'White') + ' vs ' + (g.H.Black || 'Black'); } catch {}
    const row = el('div','', 'friend-row'); row.append(button(label,()=>{ dialog.close(); openShared(data.pgn); }));
    if (data.owner === uid) row.append(button('Unshare',async()=>{ await FS.deleteDoc(d.ref); row.remove(); })); box.append(row);
  }
  box.append(button('Close',()=>dialog.close())); dialog.append(box); document.body.append(dialog); dialog.addEventListener('close',()=>dialog.remove(),{once:true}); dialog.showModal();
}
