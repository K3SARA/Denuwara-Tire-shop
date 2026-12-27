/**
 * J&Co loading animation (from icons/jco-loader.svg), drawn inline so it
 * follows the theme colour. Its styles and keyframes live in components.css.
 * Every copy gets its own clip-path ids so several can show at once.
 *
 *   jcoLoader({ width: 120 })            -> the SVG markup
 *   jcoLoadingBlock('Loading bills...')  -> centred loader + caption for lists
 *   hydrateJcoLoaders(root)              -> fills <span data-jco-loader> slots
 */
(function () {
  let seq = 0;

  function jcoLoader(opts = {}) {
    const width = Number(opts.width) || 148;
    const height = Math.round((width * 96) / 296);
    const n = `${Date.now().toString(36)}${(seq++).toString(36)}`;
    const id = (k) => `jco-clip-${k}-${n}`;
    return `<svg class="jco-loader" xmlns="http://www.w3.org/2000/svg" viewBox="0 20 1036 336" width="${width}" height="${height}" fill="none" role="img" aria-label="Loading">
  <defs>
    <clipPath id="${id('j')}"><path clip-rule="evenodd" d="M149.6 37.8H198V245C198 298 159 337.3 108 337.3C68 337.3 36 319 17.3 284.5L54.8 261.5C66 282 83 293 105 293C133 293 149.6 273 149.6 240Z"/></clipPath>
    <clipPath id="${id('a')}"><path clip-rule="evenodd" d="M437 186H476.7C468 214 457 246 442.5 270L496.5 332.3H444.5L417.5 302C397 322 368 337.6 333 337.6C278 337.6 239 305 239 259C239 220 264 191 300.5 175C284 157 272.5 136 272.5 111C272.5 72 303 45 345 45C386 45 415 71 415 109C415 140 396 160 362 180.5L415.5 240C425 224 433 206 437 186ZM327 201C303 218 284 233 284 257C284 283 306 299.6 334 299.6C358 299.6 377 289 393 274ZM340 153.5C326 138 314 127 314 109C314 92 326 82 345 82C363 82 375 92 375 109C375 126 362 135 340 153.5Z"/></clipPath>
    <clipPath id="${id('c')}"><path clip-rule="evenodd" d="M703 161.5C683 130 650 112.6 614 112.6A114 112.35 0 0 0 500 225A114 112.35 0 0 0 614 337.3C650 337.3 683 320 703 289.5L667 266A65 69 0 0 1 612 294A65 69 0 0 1 612 156A65 69 0 0 1 665.5 185Z"/></clipPath>
    <clipPath id="${id('o')}"><path clip-rule="evenodd" d="M718 225A112.2 112.4 0 1 1 942.4 225A112.2 112.4 0 1 1 718 225ZM765 225A65 69 0 1 0 895 225A65 69 0 1 0 765 225Z"/></clipPath>
  </defs>
  <g clip-path="url(#${id('j')})"><path class="jco-line jco-j" pathLength="1" d="M22 262C44 299 74 315 107 315C150 315 173.7 287 173.7 243V30"/></g>
  <g clip-path="url(#${id('a')})"><path class="jco-line jco-a" pathLength="1" d="M317 160.5L312 155C298 140 293 128 293 110C293 80 315 63 345 63C375 63 395 82 395 109C395 135 375 150 345 168L310 190C280 208 261 228 261 258C261 295 292 318.5 333 318.5C400 318.5 440 255 459 178"/></g>
  <g clip-path="url(#${id('a')})"><path class="jco-line jco-d" pathLength="1" d="M484 346L306 149"/></g>
  <g clip-path="url(#${id('c')})"><path class="jco-line jco-c" pathLength="1" d="M692.7 186.8A89 90.5 0 1 0 692.7 263.2"/></g>
  <g clip-path="url(#${id('o')})"><path class="jco-line jco-o" pathLength="1" d="M830 315.5A89 90.5 0 0 1 830 134.5A89 90.5 0 0 1 830 315.5H822"/></g>
  <g class="jco-x"><g class="jco-y"><circle class="jco-dot" cx="986.7" cy="305" r="30.6"/></g></g>
</svg>`;
  }

  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  }

  function jcoLoadingBlock(text = 'Loading...', opts = {}) {
    return `<div class="jco-loading-block" role="status" aria-live="polite">${jcoLoader({ width: opts.width || 112 })}${text ? `<span class="jco-loading-caption">${esc(text)}</span>` : ''}</div>`;
  }

  function hydrateJcoLoaders(root = document) {
    root.querySelectorAll('[data-jco-loader]').forEach((slot) => {
      if (slot.dataset.jcoReady === '1') return;
      slot.innerHTML = jcoLoader({ width: Number(slot.dataset.width) || undefined });
      slot.dataset.jcoReady = '1';
    });
  }

  window.jcoLoader = jcoLoader;
  window.jcoLoadingBlock = jcoLoadingBlock;
  window.hydrateJcoLoaders = hydrateJcoLoaders;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => hydrateJcoLoaders());
  } else {
    hydrateJcoLoaders();
  }
})();
