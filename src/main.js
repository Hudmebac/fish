import { Sim } from './sim/sim.js';

function boot() {
  try {
    // inside the desktop app there is nothing to download, so the link is hidden
    document.documentElement.classList.toggle('is-desktop', !!(window.abyssDesktop && window.abyssDesktop.desktop));
    window.sim = new Sim();
  } catch (err) {
    console.error('Boot failed', err);
    const el = document.getElementById('loadText');
    if (el) el.textContent = 'WebGL is not available in this browser.';
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
