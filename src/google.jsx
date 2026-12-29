// "Continue with Google" button.
//
// CLIENT_ID is the public Google client ID (not a secret). While it is empty the
// button is hidden, unless the test site supplies a stand-in (see testsite.jsx).
// Google hands back a signed credential; it goes to the google_* calls in
// Storage, which keep only a scrambled account number. No email, name or photo.
import { useEffect, useRef } from 'react'

export const CLIENT_ID = '';
export const googleTest = { StandIn: null };   // set by testsite.jsx only
export const googleReady = () => !!(CLIENT_ID || googleTest.StandIn);

let loading = null;
let active = null;   // the button last pressed gets the answer
function loadGoogle() {
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => {
        window.google.accounts.id.initialize({
          client_id: CLIENT_ID, auto_select: false,
          callback: (r) => active?.(r.credential),
        });
        resolve(window.google.accounts.id);
      };
      s.onerror = () => { loading = null; reject(new Error('blocked')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

function RealButton({ onCredential, onBlocked }) {
  const box = useRef(null);
  const cb = useRef(onCredential);
  useEffect(() => { cb.current = onCredential; });
  useEffect(() => {
    let gone = false;
    loadGoogle().then((id) => {
      if (gone || !box.current) return;
      box.current.replaceChildren();
      id.renderButton(box.current, {
        theme: 'outline', size: 'large', text: 'continue_with', logo_alignment: 'center',
        width: Math.max(200, Math.min(400, box.current.offsetWidth)),
        click_listener: () => { active = (c) => cb.current(c); },
      });
      active = active || ((c) => cb.current(c));
    }).catch(() => { if (!gone) onBlocked?.(); });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div ref={box} className="w-full flex justify-center" style={{ minHeight: 44 }} />;
}

export function GoogleButton({ onCredential, onBlocked }) {
  if (CLIENT_ID) return <RealButton onCredential={onCredential} onBlocked={onBlocked} />;
  const StandIn = googleTest.StandIn;
  return StandIn ? <StandIn onCredential={onCredential} /> : null;
}

export const GOOGLE_MSG = {
  in_use: 'That Google account is already linked to another player.',
  invalid: "Google sign-in didn't go through. Try again.",
  unauthorized: "Couldn't confirm this device is signed in to this name.",
  unavailable: "Couldn't reach the server. Try again in a moment.",
};
