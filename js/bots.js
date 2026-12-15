// The Coach's bots as characters: a pixel avatar, a personality, a voice (the description voice/make_lines.py gives the
// voice model) and the lines each one says during a game. The bots never give advice: they react to the game. The crab
// coach speaks after the game. Every line has a recording, sounds/lines/<who>/<event>-<n>.mp3, made from this file.
// Original characters, drawn and written for OpenShark.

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
};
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
// a random line for an event, and its recording's path
export function lineFor(who, ev, pickN = null) {
  const L = (LINES[who] || {})[ev]; if (!L || !L.length) return null;
  const n = pickN != null && L[pickN] ? pickN : Math.floor(Math.random() * L.length);
  return { who, ev, n, text: L[n] };
}
