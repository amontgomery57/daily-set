import { useRef, useState } from 'react'
import { startOver } from './testsite.jsx'
import { FeedbackSheet, SharedSvgDefs } from './App.jsx'
import TimedContent from './timed.jsx'
import Countdown from './countdown.jsx'
import MarksTest from './marks.jsx'
import LiveTable from './table.jsx'

// Test site only: one tab for each thing being tested. To add one, give it a
// tab here, a route in vercel.json and a place in the body below.
const TABS = [['timed', '60 Seconds'], ['countdown', 'Countdown'], ['marks', 'Outline vs Dots'], ['table', 'Table Game']];
const path = window.location.pathname.replace(/\/$/, '');
const invite = path.match(/^\/t\/([A-Za-z0-9]{4})$/)?.[1].toUpperCase() || null;
const first = invite || path === '/table' ? 'table' : path === '/marks' ? 'marks' : path === '/countdown' ? 'countdown' : 'timed';
const goTo = (url) => { try { window.history.replaceState(null, '', url); } catch { /* ignore */ } };
if (first === 'timed' && path !== '/timed') goTo('/timed');
let player = 'tester';
try { player = localStorage.getItem('daily-set:player-name') || player; } catch { /* ignore */ }

export default function Shell() {
  const [tab, setTab] = useState(first);
  const [opened, setOpened] = useState([first]);
  const [visit, setVisit] = useState(0);
  const [feedback, setFeedback] = useState(false);
  const tableUrl = useRef('/table');         // so coming back returns to your table
  const pick = (id) => {
    if (tab === 'table') tableUrl.current = window.location.pathname;
    goTo(id === 'table' ? tableUrl.current : `/${id}`);
    setTab(id); setVisit((n) => n + 1); window.scrollTo(0, 0);
    if (!opened.includes(id)) setOpened([...opened, id]);
  };
  // A puzzle or table in progress stays put while another tab is open.
  const body = (id) => ({ hidden: tab !== id, className: tab === id ? 'flex-1 flex flex-col' : '' });
  return (
    <div className="min-h-screen bg-stone-50 flex flex-col" style={{ fontFamily: '"Inter", system-ui, sans-serif' }}>
      <SharedSvgDefs />
      <header className="bg-red-700 text-white px-4 py-2.5 text-center">
        <h1 className="text-base sm:text-lg font-semibold tracking-wide leading-tight" style={{ fontFamily: '"Georgia", serif' }}>
          The Daily <span className="italic">SET</span> Puzzle
        </h1>
        <p className="text-[12px] text-red-100 mt-0.5">Test site. Nothing here counts on dailyset.net.</p>
      </header>
      <nav className="bg-white border-b border-stone-200">
        <div className="max-w-6xl mx-auto flex">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" onClick={() => pick(id)} aria-current={tab === id ? 'page' : undefined}
              className={`flex-1 px-1 py-3 text-[13.5px] max-[374px]:text-[12.5px] max-[359px]:px-0 max-[359px]:text-[11.5px] font-medium whitespace-nowrap border-b-2 ${tab === id ? 'text-red-700 border-red-700' : 'text-stone-600 border-transparent'}`}>{label}</button>
          ))}
        </div>
      </nav>
      {tab === 'timed' && <TimedContent key={visit} name={player} />}
      {tab === 'countdown' && <Countdown key={visit} />}
      {opened.includes('marks') && <div {...body('marks')}><MarksTest active={tab === 'marks'} /></div>}
      {opened.includes('table') && <div {...body('table')}><LiveTable initialCode={invite} /></div>}
      <footer className="mt-auto pt-8 pb-5 text-xs text-stone-600 flex justify-center gap-4">
        <button type="button" className="underline underline-offset-2 py-1" onClick={() => setFeedback(true)}>Send feedback</button>
        <button type="button" className="underline underline-offset-2 py-1" onClick={startOver}>Start over</button>
      </footer>
      {feedback && <FeedbackSheet name={player} view={`test_${tab}`} onClose={() => setFeedback(false)} />}
    </div>
  );
}
