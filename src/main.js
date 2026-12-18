import { Sim } from './sim/sim.js';

function boot() {
  try {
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
