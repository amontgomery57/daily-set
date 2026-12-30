import { useState } from 'react'
import { store } from './tableroom.js'
import { computerRun, decodeRun, encodeRun, runTime } from './race.js'
import { Frame, plain, primary, mono, serif } from './table.jsx'
import { RandomBoards, TodayBoard } from './timed.jsx'
import { UsedMarkToggle } from './usedmark.jsx'
import { CLIENT_ID } from './google.jsx'

// Test site only: every prototype on one page. The daily puzzle is at /daily.
const go = (url) => { window.location.href = url; };
const clock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function Part({ title, text, children }) {
  return (
    <section className="border-t border-stone-300 py-5 first:border-t-0">
      <h2 className="text-xl font-bold" style={serif}>{title}</h2>
      <p className="text-[14px] text-stone-600 leading-snug mt-0.5 mb-3">{text}</p>
      {children}
    </section>
  );
}

function Ghosts() {
  const [rows] = useState(() => {
    let saved = [];
    try { saved = JSON.parse(store.get('daily-set:races')) || []; } catch { /* none */ }
    const mine = saved.slice(0, 3).map((r) => ({ code: r.code, run: decodeRun(r.code), mine: true })).filter((r) => r.run);
    const computers = [['Easy bot', 25], ['Medium bot', 15], ['Hard bot', 8]].map(([name, pace]) => {
      const run = computerRun(name, pace);
      return { code: encodeRun(run), run };
    });
    return [...mine, ...computers];
  });
  return (
    <>
      <ul className="border-y border-stone-300 mb-3">
        {rows.map(({ code, run, mine }) => (
          <li key={code} className="border-t border-stone-300 first:border-t-0 py-2 flex items-center gap-3">
            <span className="flex-1 min-w-0 truncate text-[15px] font-semibold">{mine ? 'Your saved game' : run.name}</span>
            <span className="text-[15px] font-bold tabular-nums" style={mono}>{clock(runTime(run))}</span>
            <button type="button" className={plain} aria-label={`Race ${mine ? 'your saved game' : run.name}`} onClick={() => go(`/race#${code}`)}>Race</button>
          </li>
        ))}
      </ul>
      <button type="button" className={`${primary} w-full`} onClick={() => go('/race')}>Play alone and save your ghost</button>
    </>
  );
}

export default function Home() {
  return (
    <Frame title="Everything being tested">
      <main className="w-full max-w-md mx-auto px-4 pb-10">
        <Part title="Race a ghost" text="Same deck, same order, against a saved game. Fastest to clear it wins."><Ghosts /></Part>
        <Part title="60 seconds" text="A new board every day: 20 cards, and as many SETs as you can find in a minute.">
          <TodayBoard onOpen={(d) => go(`/timed#${d}`)} />
          <button type="button" className={`${plain} w-full mt-2 mb-3`} onClick={() => go('/timed')}>Archive</button>
          <h3 className="text-[15px] font-semibold mb-2">Random boards</h3>
          <RandomBoards onStart={(k) => go(`/timed#${k}-go`)} />
        </Part>
        <Part title="Live table" text="Play a full deck with other people, or with computer players.">
          <button type="button" className={`${primary} w-full`} onClick={() => go('/table')}>See open tables</button>
        </Part>
        <Part title="Daily puzzle" text="Used cards stay marked, wrong picks are explained, and the finish screen compares each SET with other players.">
          <div className="mb-3 text-[14px]"><UsedMarkToggle light /></div>
          <button type="button" className={`${primary} w-full`} onClick={() => go('/daily')}>Play today&rsquo;s puzzle</button>
        </Part>
        <Part title="Pages" text="New or changed pages on the main site.">
          <ul className="border-y border-stone-300">
            {[['Set database', 'sets', 'Every possible SET and how often it has come up'],
              ['Archive', 'archive', 'Difficulty stars, with a filter'],
              ['Google sign-in', 'account', CLIENT_ID ? 'Link it in My account' : 'Pretend accounts for now, in My account']].map(([t, h, d]) => (
                <li key={h} className="border-t border-stone-300 first:border-t-0">
                  <a href={`/daily#${h}`} className="block py-2.5">
                    <span className="block text-[15px] font-semibold underline underline-offset-2">{t}</span>
                    <span className="block text-[13px] text-stone-600">{d}</span>
                  </a>
                </li>
            ))}
          </ul>
        </Part>
      </main>
    </Frame>
  );
}
