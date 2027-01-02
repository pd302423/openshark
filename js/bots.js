// The Coach's bots as characters: a pixel avatar, a personality, a voice (the description voice/make_lines.py gives the
// voice model) and the lines each one says during a game. The bots never give advice: they react to the game. Your chosen
// bot coach speaks after the game. Original characters, drawn and written for OpenShark.

// A pixel picture from half-rows (the left 8 columns, mirrored to 16) or full 16-column rows. '.' is empty.
function pixels(rows, pal, mirror = true) {
  let r = '';
  rows.forEach((row, y) => {
    const full = mirror ? row + [...row].reverse().join('') : row;
    [...full].forEach((ch, x) => { if (pal[ch]) r += '<rect x="' + x + '" y="' + y + '" width="1.02" height="1.02" fill="' + pal[ch] + '"/>'; });
  });
  return '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true" class="bot-svg">' + r + '</svg>';
}

const GHOST = pixels([
  '........', '.....aaa', '...aaaaa', '..aaaaaa', '..awwaaa', '.aawaaaa', '.aaaeeaa', '.aaaeeaa',
  '.aaaaaaa', '.aaaaaam', '.aaaaaam', '.baaaaaa', '.baaaaaa', '.bbaabaa', '..b.bbab', '........',
], { a: '#c9b8ff', b: '#9a85e6', w: '#f4f0ff', e: '#2a2140', m: '#5b4a8c' });

const FOX = pixels([
  '.o......', '.oo.....', '.opo....', '.oppoooo', '.ooooooo', 'oooooooo', 'ooookkoo', 'ooookwoo',
  'owwooooo', 'owwwwooo', '.owwwwww', '..owwwww', '...owwwk', '....owww', '.....oww', '......oo',
], { o: '#ec8a3c', p: '#f6c0a0', k: '#2b1a12', w: '#f7efe3' });

const WORM = pixels([
  '........', '......gg', '.....ggg', '....gggg', '...GGGGg', '...GwkGg', '...GGGGG', '....gggg',
  '....ggmg', '.....ggg', '......gg', 'bbbbbbgg', 'bpppppbb', 'bppppppb', 'bppppppb', 'bbbbbbbb',
], { g: '#8fd35f', G: '#2d3a26', w: '#f2f6ee', k: '#1d2618', m: '#4f7d33', b: '#8a5a33', p: '#efe2c4' });

const TORTOISE = pixels([
  '....ssss', '..sshhss', '.shhsshh', '.shsshhs', 'shhsshhs', 'sssggggg', 'ssgggggg', 'sgglllgg',
  'sggkwggg', 'sggggggg', 'sgggggmm', '.sgggggg', '..gggggg', '..ffgggg', '..ff....', '........',
], { s: '#5f7f35', h: '#86a94f', g: '#bccb79', l: '#7d8a45', k: '#1f2414', w: '#f3f5e6', m: '#6b7a3a', f: '#a3b465' });

export const COACH_AVATAR = FOX;

// 12 additional original coach avatars (24 total with the 12 playable bots).
const SHARK = pixels([
  '.......a', '......aa', '.....aaa', '....aaaa', '...aaaaa', '..aabbaa', '.aabbbba', '.akwbbba',
  '.aabwwww', '.abwwwww', '.abwkwkw', '..abwwww', '..aabbbb', '...aaabb', '....a..a', '........',
], { a:'#497aa8', b:'#7eb2db', w:'#eef6fc', k:'#172638' });

const KNIGHT_PC = pixels([
  '......bb..bb....', '.....bwwbbwwb...', '....bwwwwwwwb...', '...bwkwwwwwwbb..',
  '..bwwwwwwwwwwbb.', '.bwwwwwwwwgwwbb.', '.bwwwwwwgggwwbb.', '..bbb..bwwwwwbb.',
  '.......bwwwwwwb.', '......bwwwwwwwb.', '.....bwwwwwwwwb.', '....bwwwwwwwwwb.',
  '....bbbbbbbbbbb.', '...bgggggggggggb', '..bbbbbbbbbbbbbb', '................',
], { b:'#2e3a4c', w:'#eef2f7', k:'#1a2230', g:'#f2c14e' }, false);

const QUEEN_PC = pixels([
  '.......p', '..p...py', '..y...yy', '..yy.yyy', '.pyyyyyy', '..yyyyyy', '..ggrggg', '...eeeee',
  '..eeeeee', '..eeeeee', '...eeeee', '..eeeeee', '.eeeeeee', '.yyyyyyy', '.eeeeeee', '........',
], { p:'#fff4d6', y:'#f2c14e', g:'#58b368', r:'#e05a6d', e:'#4f7e6e' });

const ROOK_PC = pixels([
  '........', '.ss.ss.s', '.ss.ss.s', '.sssssss', '.sddddds', '..sssss.', '..sswws.', '..sswds.',
  '..sswds.', '..sssss.', '..sddds.', '..sssss.', '.sssssss', '.sddddds', '.sssssss', '........',
], { s:'#98a6b8', d:'#5f6e82', w:'#dce6f2' });

const CAT = pixels([
  '........', '.a......', '.aa.....', '.apa...a', '.appaaaa', '.aaaaaaa', '.aayyaaa', '.aaykyaa',
  '.aaaaaaa', '.aawwwpw', '.aawwwww', '..awwwwa', '..aabbaa', '...abba.', '........', '........',
], { a:'#545d6e', p:'#f2a6b3', y:'#f5d061', k:'#1b1f27', w:'#eef1f6', b:'#7e899e' });

const RED_PANDA = pixels([
  '........', '.ww.....', '.wrr...r', '.wrrrrrr', '.rrrrrrr', 'rrwrrwrr', 'rrkrrwrr', 'rrkrrwwr',
  'rrwwwwwr', '.rwwkkww', '.rwwwwww', '..rddddd', '..rdwwwd', '...ddddd', '...dd.dd', '........',
], { r:'#d96838', w:'#f7efe4', k:'#241816', d:'#733829' });

const FROG = pixels([
  '........', '.gggg...', 'gwwwwg..', 'gwkkwggg', 'gwkkwggg', 'gggggggg', 'gppggggg', 'ggkggggg',
  'gggkkkkk', '.ggggggg', '..ggllgg', '..ggllgg', '...gggg.', '..gg..gg', '........', '........',
], { g:'#68b85b', w:'#f4faef', k:'#1e301b', p:'#f29fa5', l:'#a8de8a' });

const WHALE = pixels([
  '......c.', '.....c.c', '.......c', '...bbbbb', '..bbbbbb', '.bbbbbbb', '.bwbbbbb', 'bbkbbbbb',
  'bbbbbbbb', 'bbwwwwww', '.bbwwwww', '..bwwwww', '...bbbbb', '....b..b', '........', '........',
], { c:'#8ad8ff', b:'#4e86c6', w:'#edf5fc', k:'#152438' });

const CAPY = pixels([
  '.......g', '......oo', '......oo', '.bb.bbbb', '.bbbbbbb', '.bbllbbb', '.bbkkbbb', '.bbbbbdd',
  '.bbbbbdd', '.bbbbddd', '..bbbbbb', '..bbbllb', '..bbbbbb', '..bb..bb', '........', '........',
], { g:'#6db856', o:'#f5ad42', b:'#b08256', l:'#d4a87a', k:'#2e2118', d:'#6e4d35' });

const BEAR = pixels([
  '........', '.bb.....', 'bllb.bbb', 'bllbbbbb', '.bbbbbbb', '.bbbbbbb', '.bbkbbll', '.bbbbbll',
  '.bbbbwkk', '.bbbbwww', '.bbbbbll', '..bbbbbb', '..bbllbb', '..bb..bb', '........', '........',
], { b:'#946444', l:'#cfa37c', k:'#261812', w:'#efe0ce' });

const WOLF = pixels([
  '........', '.a......', '.ap....a', '.app.aaa', '.aaaaaaa', '.aawwaaa', '.awkwaaa', '.aawwaaa',
  'awwwwwww', '.awwwwww', '..awwwkk', '..awwwww', '...awwwa', '...a..aa', '........', '........',
], { a:'#8d9cb0', p:'#d9e2ec', w:'#f2f6fb', k:'#2a9df4' });

const ASTRO = pixels([
  '.......y', '.......a', '....wwww', '..wwwwww', '.wwddddw', '.wddccdw', '.wddccdw', '.wddccdw',
  '.wwddddw', '..wwwwww', '..wbggbw', '..wggggw', '...wwww.', '..ww..ww', '........', '........',
], { y:'#f5c34a', a:'#9aa8ba', w:'#edf2f7', d:'#1e2a3c', c:'#67e8f9', b:'#4e86c6', g:'#7ec850' });
const OWL = pixels([
  '.a....a.', '.aa..aa.', '.aaaaaa.', 'aabbbbaa', 'abwwwwba', 'awwekkwa', 'awwekkwa', 'abwwwwba',
  'aabkkbaa', '.aabbaaa', '.aabaaaa', '.aabaaba', '.aabbbaa', '..aaaaaa', '..bb..bb', '........',
], { a:'#758ad2', b:'#4e5f9d', w:'#e9efff', k:'#242b49' });
const LYNX = pixels([
  '.a....a.', '.aa..aa.', '.aaaaaa.', 'aappppaa', 'aaawwaaa', 'aakwwkaa', 'aakwwkaa', 'aawwwwaa',
  '.aawwaa.', '.aakkaa.', '..aaaaaa', '..apapaa', '.aapapaa', '.aabbbba', '..bb.bbb', '........',
], { a:'#e0b273', b:'#976845', p:'#f5dcb3', w:'#fff2d8', k:'#35261f' });
const DRAGON = pixels([
  '...a....', '..aa....', '..aaaaaa', '.aabbbba', 'aabwwbba', 'aabkwbba', 'aaabbbba', '.aaaaaaa',
  '..aabbaa', '.aaabbba', 'aaabbbba', 'aabbabba', '.aabbbaa', '.aa..aaa', '..a..aa.', '........',
], { a:'#d96b64', b:'#8f4347', w:'#ffdfaa', k:'#36232e' });
const BADGER = pixels([
  '........', '....bb..', '...bwwb.', '..bbwwbb', '..bwwwwb', '.bbwkwwb', '.bwwwwww', '.bwwwwkk',
  '..bwwwwk', '..bbbbbb', '.bbssbbb', '.bbssbbb', '.bssssbb', '..bbbbbb', '..bb..bb', '........',
], { b:'#526268', w:'#eef2f5', k:'#1c2226', s:'#68b8b0' });
const PENGUIN = pixels([
  '........', '.....bbb', '....bbbb', '...bwwww', '...bwkwb', '...bwyyy', '...bwwww', '..bbwwww',
  '..bbwwww', '..bbbwww', '..bbbwww', '...bbwww', '...bbbbb', '....y..y', '...yy..y', '........',
], { b:'#3e658e', w:'#edf3f8', k:'#152230', y:'#f2b84b' });
const RACCOON = pixels([
  '........', '..aa....', '.aapa...', '.aappaaa', '.aawwaaa', '.akkwwka', '.akwkkwk', '.aakkkkw',
  '..awwwww', '..aabbba', '..abwwba', '..abwwba', '..aabbbb', '...aabaa', '...kk.kk', '........',
], { a:'#8a95a5', p:'#d4dce6', w:'#f2f4f7', k:'#22262e', b:'#f2b84b' });
const BAT = pixels([
  '........', '.....aa.', '....aapa', 'aa..aapa', 'aaa.aapp', 'aabbaapp', 'aabbbwkp', '.aabbbww',
  '.aabbbww', '..aabbpp', '...aaabb', '....aabb', '.....a.a', '.....b..', '........', '........',
], { a:'#7d5294', b:'#4e315e', p:'#c782d8', w:'#f8ebff', k:'#1d1024' });
const FALCON = pixels([
  '.....aaa', '....aabb', '...aabbb', '...aabwb', '...abwkb', '...abbbb', '....byyy', '...abbby',
  '..aabbbb', '.aabbbww', '.aabbbww', '..aabbbb', '...aabba', '....b..b', '...yy..y', '........',
], { a:'#b55f42', b:'#e68961', w:'#fff1e6', k:'#291712', y:'#f2c14e' });

// kind: the training mode the bot plays (trainer.js). col: its colour in the app.
export const CHARS = {
  rematch: {
    id: 'deja', name: 'Déjà', role: 'Rematch', col: '#b9a6f5', svg: GHOST,
    about: 'A friendly ghost who remembers every game you played. Replays one up to the moment you went wrong, and watches what you do this time.',
    quote: 'Remember this game? I do.',
    voice: 'A soft, breathy, slightly eerie young man, slow and playful, like a friendly ghost teasing you, with long drawn-out vowels.',
  },
  leak: {
    id: 'vix', name: 'Vix', role: 'Leak hunter', col: '#ec8a3c', svg: FOX,
    about: 'A sly fox who studies your habits. Plays full games and sets traps of the kind you fall for most.',
    quote: 'A fox never shows her plans.',
    voice: 'A sly, confident young woman, quick and teasing, with a smug smile you can hear, playful and mischievous.',
  },
  opening: {
    id: 'page', name: 'Page', role: 'Opening sparring', col: '#8fd35f', svg: WORM,
    about: 'A bookworm who took notes on all your games. Plays the replies your opponents really played, in your worst openings.',
    quote: 'I’ve read all your games, you know.',
    voice: 'An excited, nerdy young man, fast and a little nasal, eager and enthusiastic, like a bookish student who loves facts.',
  },
  convert: {
    id: 'tank', name: 'Tank', role: 'Win the won game', col: '#86a94f', svg: TORTOISE,
    about: 'A stubborn old tortoise. Starts where you were winning but didn’t win, and defends like a wall. Finish the job.',
    quote: 'I don’t go down easily.',
    voice: 'A deep, slow, gravelly old man, calm and stubborn, unhurried and steady, with a dry sense of humour.',
  },
  tempo: {
    id: 'ember', name: 'Ember', role: 'King attacker', col: '#d96b64', svg: DRAGON,
    about: 'A fire dragon who chases checks, sacrifices initiative, and hunts the king among sound moves.',
    quote: 'Keep the king on the run.',
    voice: '',
  },
  position: {
    id: 'sable', name: 'Sable', role: 'Positional player', col: '#758ad2', svg: OWL,
    about: 'A patient owl who favours central squares, harmony, and active minor pieces among sound choices.',
    quote: 'Every square matters.',
    voice: '',
  },
  tactics: {
    id: 'dash', name: 'Dash', role: 'Tactical scout', col: '#e0b273', svg: LYNX,
    about: 'A sharp lynx who jumps on loose pieces, checks, forks, and forcing sequences.',
    quote: 'Spot the loose piece.',
    voice: '',
  },
  endgame: {
    id: 'bram', name: 'Bram', role: 'Endgame grinder', col: '#68b8b0', svg: BADGER,
    about: 'A steady badger who welcomes trades when ahead, activates the king, and pushes passed pawns.',
    quote: 'Trade down and win the race.',
    voice: '',
  },
  solid: {
    id: 'mira', name: 'Mira', role: 'Solid defender', col: '#79b9f2', svg: PENGUIN,
    about: 'A calm penguin who castles early, protects every pawn, and waits for you to overextend.',
    quote: 'No weaknesses. Try again.',
    voice: '',
  },
  gambit: {
    id: 'pip', name: 'Pip', role: 'Gambit trickster', col: '#f2b84b', svg: RACCOON,
    about: 'A mischievous raccoon who grabs open files, pushes central pawns, and keeps positions wild.',
    quote: 'Count the tempo, not the pawn.',
    voice: '',
  },
  knight: {
    id: 'vesper', name: 'Vesper', role: 'Knight outpost', col: '#c782d8', svg: BAT,
    about: 'A nimble bat who loves closed centres, tricky forks, and manoeuvring knights to deep outposts.',
    quote: 'Mind the hops in the dark.',
    voice: '',
  },
  bishop: {
    id: 'sol', name: 'Sol', role: 'Diagonal sniper', col: '#e68961', svg: FALCON,
    about: 'A keen falcon who opens long diagonals and keeps both bishops sweeping across the board.',
    quote: 'Clear lines belong to me.',
    voice: '',
  },
};
export const EXTRA_AVATARS = [
  { id:'shark', name:'Finn', role:'OpenShark mascot', col:'#7eb2db', svg:SHARK },
  { id:'knightpc', name:'Valen', role:'White knight', col:'#eef2f7', svg:KNIGHT_PC },
  { id:'queenpc', name:'Lyra', role:'Royal queen', col:'#f2c14e', svg:QUEEN_PC },
  { id:'rookpc', name:'Bastion', role:'Fortress rook', col:'#98a6b8', svg:ROOK_PC },
  { id:'cat', name:'Nori', role:'Midnight cat', col:'#f5d061', svg:CAT },
  { id:'redpanda', name:'Momo', role:'Red panda', col:'#d96838', svg:RED_PANDA },
  { id:'frog', name:'Sage', role:'Pond frog', col:'#68b85b', svg:FROG },
  { id:'whale', name:'Atlas', role:'Blue whale', col:'#4e86c6', svg:WHALE },
  { id:'capy', name:'Yuzu', role:'Calm capybara', col:'#f5ad42', svg:CAPY },
  { id:'bear', name:'Bruno', role:'Grizzly bear', col:'#b8825a', svg:BEAR },
  { id:'wolf', name:'Fen', role:'Arctic wolf', col:'#8d9cb0', svg:WOLF },
  { id:'astro', name:'Nova', role:'Star bot', col:'#67e8f9', svg:ASTRO },
];
export const COACH_AVATARS = [...Object.values(CHARS), ...EXTRA_AVATARS];
export const coachEntry = id => COACH_AVATARS.find(c => c.id === id) || CHARS.leak;
export const coachAvatar = id => coachEntry(id).svg || COACH_AVATAR;
export const COACH_VOICE = 'A warm, friendly, upbeat man in his thirties, a chess coach, clear and encouraging, at a relaxed pace.';
export const charOf = kind => CHARS[kind] || CHARS.leak;

// What each one says. hello: the game starts. takes: it takes one of your pieces. ouch: you take one of its pieces.
// gift: you gave something away. nice: you found a strong move. check / checked: it checks you / you check it.
// ahead / behind: it is clearly winning / losing (said once). takeback: you took a move back. win / lose / draw: the game
// ends. resign: you resigned. Some have their own: repeat / fixed (Déjà: you did / didn't repeat the old mistake),
// offbook (Page: your opponents' moves have run out).
export const LINES = {
  deja: {
    hello: ['Boo! Remember this game? I do. I remember everything.', 'Back from the past! Let’s replay your old game, shall we?', 'Ooooh, this position looks familiar. Let’s see what you do this time.'],
    takes: ['I’ll just float away with this piece.', 'Mine now. Spooky, isn’t it?', 'That piece has crossed over. To my side.'],
    ouch: ['Hey! I was attached to that one.', 'Ooh, that one went right through me.', 'Fine, take it. Ghosts don’t need much.'],
    gift: ['A gift? For me? You shouldn’t have!', 'Ooooh, thank you. Ghosts love free things.', 'Now that was a scary move. For you.'],
    nice: ['Hmm. That was a strong move. Spooky strong.', 'Now that sent a chill down my spine.', 'Okay, that one even scared me.'],
    check: ['Check! Boo!', 'Check. Did that make you jump?', 'Check! Your king looks a bit pale.'],
    checked: ['Check? I can just float away, you know.', 'Eek! My king.', 'Careful! I’m very delicate.'],
    ahead: ['Things are looking ghostly for you.', 'I can see the end of this game from here.'],
    behind: ['Hmm. This isn’t how I remember it.', 'I may have to haunt this position a little longer.'],
    takeback: ['Rewinding time? I approve.', 'Back to the past we go.'],
    win: ['Checkmate! See you at my next haunting.', 'Checkmate. Boo! Better luck next time.'],
    lose: ['You beat me! I’ll fade away gracefully.', 'Well played. I’m drifting back into the past now.'],
    draw: ['A draw. Neither of us gets to haunt the other.', 'A draw. How very ghostly: nothing happened.'],
    resign: ['Giving up? I’ll float off, then.', 'Resigned already? Boo hoo.'],
    repeat: ['Déjà vu! You played the very same move last time.', 'Ooooh, same move as before. History repeats itself!'],
    fixed: ['A different move this time! You remembered.', 'That’s not what you played last time. Interesting…'],
  },
  vix: {
    hello: ['Hello there. I’ve heard all about your little habits.', 'Let’s play. I’ll try not to set too many traps. Maybe.', 'A fox never shows her plans. Your move.'],
    takes: ['Snatched it. Foxes are quick like that.', 'Ooh, thank you. Into my den it goes.', 'Too slow! That one’s mine.'],
    ouch: ['Hmph. I was going to use that.', 'Clever. I didn’t like that piece anyway.', 'You’ll pay for that one.'],
    gift: ['Oh, you walked right into my trap.', 'Mmm, that’s exactly what I was hoping for.', 'Snap! Caught you.'],
    nice: ['Oh. You spotted that. How annoying.', 'Not bad. Not bad at all.', 'Hmm, you’re sharper than I thought.'],
    check: ['Check, darling.', 'Check. Run, little king.', 'Check! Where will you hide?'],
    checked: ['Check? How rude.', 'Oh, you’re chasing me now?', 'A check. Cute.'],
    ahead: ['I can smell victory.', 'This is going exactly to plan.'],
    behind: ['Hmm. This isn’t going to plan.', 'Don’t get comfortable. Foxes bite back.'],
    takeback: ['Changing your mind? I saw that.', 'Take it back, then. I’ll find another trap.'],
    win: ['Checkmate. The fox wins again.', 'And that’s the game. Better luck next time.'],
    lose: ['You outfoxed the fox. I’m impressed.', 'Fine. You win. This time.'],
    draw: ['A draw? I suppose I’ll allow it.', 'Nobody wins. How boring.'],
    resign: ['Giving up already? I was just getting started.', 'Running away? Smart, in a way.'],
  },
  page: {
    hello: ['Oh good, an opening! I’ve read all your games, you know.', 'Let’s play the lines your opponents really played. I took notes.', 'Page here. I memorised every move your opponents made against you.'],
    takes: ['Captured! My notes said that was coming.', 'I’ll be taking that, according to the book.', 'That goes in my collection. Thank you!'],
    ouch: ['Oh no, that wasn’t in my notes.', 'Hey! That was my favourite piece.', 'Ow. Let me write that down.'],
    gift: ['Oh! That’s a famous mistake. It’s in chapter three.', 'Interesting choice. The books don’t recommend it.', 'Ooh, a blunder! Fascinating!'],
    nice: ['Ooh, that’s a strong move. I need to update my notes.', 'Now that’s textbook. Literally.', 'Wow, you’ve been studying!'],
    check: ['Check! Just like in the book.', 'Check. That’s in all the classics.', 'Check! I’ve always wanted to say that.'],
    checked: ['Check? That’s not in my book!', 'Eep! My king.', 'A check. Let me look this up.'],
    ahead: ['According to my calculations, I’m winning.', 'This is going like a chapter I’ve read before.'],
    behind: ['Hmm, I’m running out of book.', 'I don’t think I’ve read this chapter.'],
    takeback: ['A takeback? Let me turn back a page.', 'Rewriting history. I like it.'],
    win: ['Checkmate! Just like it says in the book.', 'Checkmate. That one’s going in my notes.'],
    lose: ['You win! I’ll have to read more.', 'Well played. That’s a game for the books.'],
    draw: ['A draw. A perfectly balanced ending.', 'A draw! Very theoretical.'],
    resign: ['You resigned? I had three more chapters planned.', 'Closing the book early, then.'],
    offbook: ['That’s the end of my notes. Now we’re both on our own.', 'Out of book! Now it gets exciting.'],
  },
  tank: {
    hello: ['You were winning here once. Let’s see you finish it.', 'I’m Tank. I don’t go down easily.', 'Take your time. I’ve got a hard shell.'],
    takes: ['Slow and steady. And now that piece is mine.', 'Hm. I’ll take that.', 'Every piece counts. Especially yours.'],
    ouch: ['Hmph. Barely felt it.', 'Ow. My shell is thick, but not that thick.', 'Fine. I’ve lost pieces before.'],
    gift: ['Oh ho. Now that’s a chance for an old tortoise.', 'You let me back in. I’ll take it.', 'Hmm. Slipping, are we?'],
    nice: ['Hm. That was a good move. I’ll give you that.', 'Strong. Very strong.', 'You’re making this hard for an old tortoise.'],
    check: ['Check. Slowly does it.', 'Check. No rush.', 'Check, young one.'],
    checked: ['Check. I’ll just tuck my head in.', 'A check. I’ve survived worse.', 'Hm. Into the shell, king.'],
    ahead: ['Slow and steady wins the race.', 'I told you. I don’t go down easily.'],
    behind: ['I’m not finished yet.', 'Still here. Still stubborn.'],
    takeback: ['Take it back. I can wait. I’m good at waiting.', 'No hurry. Try again.'],
    win: ['Checkmate. Slow and steady, like I said.', 'And the tortoise wins again.'],
    lose: ['You did it. You finished the job.', 'Well played. That’s how you win a won game.'],
    draw: ['A draw. I held on.', 'A draw. Not bad for an old shell.'],
    resign: ['Giving up? I was only just warming up.', 'Resigned? Patience, young one.'],
  },
  // the crab, after the game
  crab: {
    going: ['Good game! Let me go through it.', 'Let’s see how that went.'],
    won: ['Nicely done! Here’s your game review.', 'A win! Let’s see how clean it was.'],
    lost: ['Tough one. Let’s look at what happened.', 'That one got away. Here’s your game review.'],
    drew: ['A draw. Here’s how it went.'],
    clean: ['That was a really clean game.', 'Very accurate play. Well done.'],
    solid: ['Solid play, with a few slips.', 'Mostly good moves, and a couple of slips.'],
    rough: ['Quite a few slips this time. The review shows where.', 'A rough one. Your biggest mistakes are listed below.'],
    look: ['Click any move in the list to see it on the board.'],
  },
};
// Text for the newer personalities works cleanly with or without recorded audio.
const newLines = {
  ember: {
    hello: ['Ember here. Let’s bring the heat.', 'Watch your king. I love a good chase.'],
    takes: ['Burned right through that one.', 'Mine now. Keep up.'],
    ouch: ['Sharp reply! That singed a scale.', 'Good catch. I’ll light another fire.'],
    gift: ['Opening lines toward your king? Yes please.', 'A spark is all I need!'],
    nice: ['Solid defence. You cooled that down.', 'Impressive! Right past the flames.'],
    check: ['Check! Feel the heat.', 'Check! Where does your king go now?'],
    checked: ['My king? Quick, find cover.', 'Okay, you brought the fire to me.'],
    ahead: ['The attack is rolling now.', 'Your king looks wide open.'],
    behind: ['Time to regroup and rekindle.', 'Still plenty of sparks left.'],
    takeback: ['Second try? Go ahead.', 'Back before the smoke cleared.'],
    win: ['Checkmate! Caught in the blaze.', 'Game over — too hot to hold.'],
    lose: ['Well defended! You put out the fire.', 'Clean win. My attack fizzled.'],
    draw: ['A draw. Stalemated in the embers.', 'No winner this round.'],
    resign: ['Calling it early? Good sparring.', 'We’ll attack again soon.'],
  },
  sable: {
    hello: ['Let’s find the quietest strong squares.', 'Harmony first, tactics second.'],
    takes: ['A tidy exchange.', 'That improves my structure.'],
    ouch: ['Well timed. You earned that square.', 'Fair trade for you.'],
    gift: ['That softens your position.', 'A small gift, a long-term edge.'],
    nice: ['A calm, accurate choice.', 'Textbook coordination.'],
    check: ['Check. A precise tempo.', 'Check, keeping control.'],
    checked: ['Check? Let me restore order.', 'I should shelter the king cleanly.'],
    ahead: ['My pieces share every key line.', 'Slow squeeze in progress.'],
    behind: ['I need better piece harmony.', 'Time to repair the structure.'],
    takeback: ['Re-evaluating is wise.', 'Let’s inspect that square again.'],
    win: ['Checkmate. Structure decided it.', 'A clean positional finish.'],
    lose: ['Well played — your plan beat mine.', 'You outmanoeuvred me fairly.'],
    draw: ['A balanced draw.', 'Equal squares, equal result.'],
    resign: ['Resigned? Let’s review the turning point.', 'Good game.'],
  },
  dash: {
    hello: ['Ready to spot tactics?', 'Eyes sharp — loose pieces don’t last long.'],
    takes: ['Snatched that one!', 'Fast eyes, fast paws.'],
    ouch: ['Whoa, you caught me sleeping!', 'Nice shot — right back at me.'],
    gift: ['There’s my opening!', 'Ooh, a loose piece!'],
    nice: ['Sharp calculation.', 'You spotted the threat right away.'],
    check: ['Check! Forcing move.', 'Check — stay alert!'],
    checked: ['Check? Let me trace the tactic.', 'Careful! Good counter-punch.'],
    ahead: ['Every tactic is clicking.', 'The board is full of targets.'],
    behind: ['Need to watch the counter-threats.', 'Time to dodge a trap.'],
    takeback: ['One more look? Sure.', 'Let’s rewind that combination.'],
    win: ['Checkmate! Clean tactic.', 'Snap — mate on the board.'],
    lose: ['You found the sharper tactic!', 'Well calculated.'],
    draw: ['A draw. Nobody blinked.', 'Balanced tactics!'],
    resign: ['Good hustle. Check the review lines!', 'Next round, stay sharp.'],
  },
  bram: {
    hello: ['Welcome to the endgame grind.', 'Small edges add up.'],
    takes: ['One piece closer to a clean ending.', 'Happy to simplify.'],
    ouch: ['Good counterplay there.', 'Fair grab. Keep watching the pawns.'],
    gift: ['Every pawn counts in my world.', 'I’ll convert that slowly.'],
    nice: ['Active play. That keeps it tough.', 'Nice precision.'],
    check: ['Check. Centralising with tempo.', 'Check. Every tempo matters.'],
    checked: ['Check? Let the king step aside.', 'I’ve held worse endings.'],
    ahead: ['Time to trade down and march.', 'Passed pawns are hungry.'],
    behind: ['I can still build a fortress.', 'Never resign an endgame early.'],
    takeback: ['Rewind the pawn race.', 'Try a cleaner conversion.'],
    win: ['Checkmate. Slow, steady, finished.', 'Textbooks love that conversion.'],
    lose: ['You calculated the finish cleanly.', 'Well converted!'],
    draw: ['A textbook draw.', 'Honours even in the ending.'],
    resign: ['Fair enough. Review the pawn breaks.', 'Good sparring.'],
  },
  mira: {
    hello: ['Play calm, stay safe.', 'Let’s see if you can crack the shell.'],
    takes: ['Only what is safe to take.', 'A clean capture.'],
    ouch: ['Nice breakthrough.', 'You found a real seam.'],
    gift: ['Too ambitious — I’ll hold this.', 'That opened a door for me.'],
    nice: ['Very patient move.', 'Hard to argue with that one.'],
    check: ['Check. Safe and simple.', 'Check — still solid.'],
    checked: ['Check? Calm defence holds.', 'Let me tuck away cleanly.'],
    ahead: ['Steady advantage, zero risks.', 'Everything is defended twice.'],
    behind: ['Time to dig in and simplify.', 'Let’s test your patience.'],
    takeback: ['Calm second look.', 'Take your time.'],
    win: ['Checkmate. Patience paid off.', 'Defence turns into victory.'],
    lose: ['You broke through cleanly.', 'Well earned attack!'],
    draw: ['A rock-solid draw.', 'Nothing slipped past either side.'],
    resign: ['Good game — we can review it together.', 'Until next match.'],
  },
  pip: {
    hello: ['Want to trade a pawn for chaos?', 'Keep your calculator warm!'],
    takes: ['Yoink! Into the stash.', 'Shiny piece, thank you.'],
    ouch: ['Hey, that was part of my trick!', 'Okay, rude!'],
    gift: ['Chaos rewards the bold!', 'Don’t blink — that’s juicy!'],
    nice: ['You saw right through my bluff!', 'Okay, fair defence.'],
    check: ['Check! Catch me if you can.', 'Surprise check!'],
    checked: ['Uh oh, my king got adventurous.', 'A counter-gambit!'],
    ahead: ['Activity beats material every day!', 'Watch those open files!'],
    behind: ['Maybe that pawn wasn’t free…', 'Still got one trick left!'],
    takeback: ['Ooh, dodged my trap?', 'Try another wild line!'],
    win: ['Checkmate! Gambits forever.', 'Tempo wins again!'],
    lose: ['Refuted! Teach me that line.', 'Nicely calmed down.'],
    draw: ['Perpetual chaos — a draw!', 'Even wildness ends square.'],
    resign: ['Good game! Peek at the sharp lines.', 'Another round soon!'],
  },
  vesper: {
    hello: ['Watch the knight squares tonight.', 'Ready for a tricky hop?'],
    takes: ['Landed right on target.', 'Two forks for the price of one?'],
    ouch: ['Spotted my perch!', 'Fair swap — watch the other knight.'],
    gift: ['Perfect outpost left behind.', 'That knight just woke up.'],
    nice: ['Clean control of the dark squares.', 'Nice prophylactic move.'],
    check: ['Check from the shadows!', 'Watch the knight check!'],
    checked: ['Flapped away in time.', 'Let me sidestep quietly.'],
    ahead: ['My knights own the centre.', 'Too many forks to cover.'],
    behind: ['Time to re-route quietly.', 'The night isn’t over yet.'],
    takeback: ['Hop back and look again.', 'Take another angle.'],
    win: ['Checkmate! Out of nowhere.', 'Good night — neat finish.'],
    lose: ['You boxed my knights out.', 'Sharp defence!'],
    draw: ['A quiet draw in the dark.', 'Well fought.'],
    resign: ['Good sparring. Check the knight hops!', 'See you after dusk.'],
  },
  sol: {
    hello: ['Let’s open some long diagonals.', 'Bishops love breathing room.'],
    takes: ['Swept clean across the board.', 'Long reach wins that square.'],
    ouch: ['Cut off my sightline!', 'Nice block on the diagonal.'],
    gift: ['What a gift of an open diagonal.', 'I see all the way to your king.'],
    nice: ['Smart way to blunt the bishop.', 'Clean blockade.'],
    check: ['Check from across the board!', 'Long-range check!'],
    checked: ['Stepping off the open line.', 'Fair warning!'],
    ahead: ['Both diagonals belong to me.', 'Clear skies ahead.'],
    behind: ['Need to free the bishops.', 'Locked position — tricky!'],
    takeback: ['Shift the angle and retry.', 'Good idea checking that line.'],
    win: ['Checkmate. Right down the diagonal.', 'Sniper finish.'],
    lose: ['You shut down every line.', 'Well played!'],
    draw: ['Opposite colours, equal draw.', 'A balanced horizon.'],
    resign: ['Great game — let’s inspect the diagonals.', 'Ready whenever you are.'],
  },
};
for (const [who, map] of Object.entries(newLines)) {
  LINES[who] = map;
}
// a random line for an event, and its recording's path
export function lineFor(who, ev, pickN = null) {
  const L = (LINES[who] || {})[ev]; if (!L || !L.length) return null;
  const n = pickN != null && L[pickN] ? pickN : Math.floor(Math.random() * L.length);
  return { who, ev, n, text: L[n] };
}
