// Final cleanup: set DEFAULT_FONT to the chosen letter and FONT_PREVIEW_ENABLED to false.
export const DEFAULT_FONT = 'a';
export const FONT_PREVIEW_ENABLED = false;
const STORAGE_KEY = 'variations.entryTypography.v1';
const fonts = {
  a: 'Fraunces · Heavy serif',
  b: 'Playfair Display · Editorial serif',
  c: 'Nunito · Rounded sans',
  d: 'System UI · Geometric sans',
};
let selected = DEFAULT_FONT;
let locked = !FONT_PREVIEW_ENABLED;
if (FONT_PREVIEW_ENABLED) {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Object.hasOwn(fonts, saved.font)) {
      selected = saved.font;
      locked = saved.locked === true;
    }
  } catch { /* Font preview also works when browser storage is unavailable. */ }
  if (new URLSearchParams(location.search).get('fontPreview') === '1') locked = false;
}

export function entryMarkup() {
  return `<section class="entry" data-font="${selected}">
    <div class="entry-center"><h1 class="wordmark" tabindex="-1">Variations</h1></div>
    ${locked ? '' : `<div class="font-preview" aria-label="Temporary wordmark font comparison">
      <p class="font-preview-caption" aria-live="polite">${selected.toUpperCase()} · ${fonts[selected]}</p>
      <div class="font-preview-controls"><div class="font-options" role="group" aria-label="Wordmark font">
        ${Object.entries(fonts).map(([key,label]) => `<button type="button" data-font-choice="${key}" aria-label="Variant ${key.toUpperCase()}: ${label}" aria-pressed="${key === selected}">${key.toUpperCase()}</button>`).join('')}
      </div><button type="button" class="font-lock" data-action="lock-font">Use this font</button></div>
    </div>`}
    <a class="primary" href="#timeline">Begin</a>
  </section>`;
}

export function handleTypographyAction(target) {
  if (target.dataset.fontChoice && Object.hasOwn(fonts, target.dataset.fontChoice)) {
    selected = target.dataset.fontChoice;
    return { focus: `[data-font-choice="${selected}"]` };
  }
  if (target.dataset.action === 'lock-font') {
    locked = true;
    const url = new URL(location.href);
    url.searchParams.delete('fontPreview');
    history.replaceState(null, '', url);
    let saved = true;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ font: selected, locked: true })); }
    catch { saved = false; }
    return { focus: '.entry .primary', announcement: `${fonts[selected]} selected. Preview controls hidden.${saved ? '' : ' Browser storage is unavailable; this choice lasts for this session.'}` };
  }
  return null;
}
