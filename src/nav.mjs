// Phone menu: the toggle opens the site links under the header (styles.css hides the toggle on wider screens).
// Closes on a link, Escape, or a tap outside, never on its own.
const nav = document.querySelector('.nav'), toggle = nav?.querySelector('.nav-toggle');
const set = (open, focusToggle = false) => {
  nav.toggleAttribute('data-open', open);
  toggle.setAttribute('aria-expanded', String(open));
  if (focusToggle) toggle.focus();
};
if (toggle) {
  toggle.addEventListener('click', () => set(!nav.hasAttribute('data-open')));
  nav.querySelector('.nav-menu').addEventListener('click', (e) => { if (e.target.closest('a')) set(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.hasAttribute('data-open')) set(false, true); });
  document.addEventListener('click', (e) => { if (!nav.contains(e.target)) set(false); });
}
