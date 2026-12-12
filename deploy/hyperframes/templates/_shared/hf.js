/*
 * Shared runtime of the vetted Persian/RTL templates (HiveGPT clip worker).
 *
 * Rules every template follows through these helpers:
 * - text is set with textContent only, never as HTML;
 * - motion is per word or per line: a word is one span and is never split into letters, so
 *   Persian letters stay joined and half-spaces (ZWNJ, U+200C) are kept;
 * - every text element gets its own bidi paragraph (`.t`), Latin words are isolated LTR spans;
 * - numbers that stand alone are shown with Persian digits; motion enters from the right.
 *
 * The worker sets the reserved variables `hfDur` (scene seconds), `hfCaptions` (0/1) and
 * `hfWords` (JSON [[word, startSec, endSec], ...] relative to the scene).
 */
/* global gsap */
(function () {
  var V = (window.__hyperframes && window.__hyperframes.getVariables()) || {};
  var FA = '\u06f0\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7\u06f8\u06f9';
  var LATIN = /[A-Za-z]/;
  var NUMBER = /^[+-]?\d+([.,\u066b]\d+)?%?$/;
  var dur = Math.max(1, Number(V.hfDur) || 8);
  var tl = gsap.timeline({ paused: true });

  function toFa(s) {
    return String(s).replace(/[0-9]/g, function (d) {
      return FA[d];
    });
  }
  function toAscii(s) {
    return String(s)
      .replace(/[\u06f0-\u06f9]/g, function (d) {
        return String(d.charCodeAt(0) - 0x06f0);
      })
      .replace(/[\u0660-\u0669]/g, function (d) {
        return String(d.charCodeAt(0) - 0x0660);
      })
      .replace(/[\u066b]/g, '.')
      .replace(/[\u066c,]/g, '');
  }
  /** A number with Persian digits, the Persian thousands separator and decimal sign. */
  function num(n, decimals) {
    var small = Math.abs(n) < 10 && n % 1 !== 0 ? 1 : 0;
    var d = decimals == null ? small : decimals;
    var fixed = Math.abs(n).toFixed(d);
    var parts = fixed.split('.');
    var whole = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '\u066c');
    var out = toFa(whole) + (parts[1] ? '\u066b' + toFa(parts[1]) : '');
    return (n < 0 ? '\u2212' : '') + out;
  }
  /** Persian digits for tokens that are plain numbers; Latin tokens (v0.40.50, API) stay as written. */
  function digits(text) {
    return String(text)
      .split(/(\s+)/)
      .map(function (token) {
        return NUMBER.test(token) && !LATIN.test(token) ? toFa(token) : token;
      })
      .join('');
  }
  function list(value, max) {
    return String(value == null ? '' : value)
      .split('|')
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean)
      .slice(0, max || 12);
  }
  function nums(value, max) {
    return list(value, max).map(function (s) {
      var n = Number(toAscii(s));
      return Number.isFinite(n) ? n : 0;
    });
  }
  /** Direction of a text from its first strong letter (Persian/Arabic or Latin); Persian when none. */
  function dirOf(value) {
    var m = /[A-Za-z\u0590-\u08ff\ufb1d-\ufefc]/.exec(String(value == null ? '' : value));
    return m && LATIN.test(m[0]) ? 'ltr' : 'rtl';
  }
  function text(el, value) {
    el.textContent = digits(value == null ? '' : value);
    el.dir = dirOf(value);
    if (!el.classList.contains('t')) el.classList.add('t');
    return el;
  }
  /** Fills `el` with one span per word (whitespace only splits; ZWNJ is not whitespace). */
  function words(el, value, cls) {
    el.textContent = '';
    el.dir = dirOf(value);
    if (!el.classList.contains('t')) el.classList.add('t');
    var out = [];
    String(value == null ? '' : value)
      .split(/\s+/)
      .filter(Boolean)
      .forEach(function (word, i) {
        if (i > 0) el.appendChild(document.createTextNode(' '));
        var span = document.createElement('span');
        span.className = 'w' + (cls ? ' ' + cls : '') + (LATIN.test(word) ? ' latin' : '');
        span.textContent = digits(word);
        el.appendChild(span);
        out.push(span);
      });
    return out;
  }
  function el(tag, cls, parent) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (parent) parent.appendChild(node);
    return node;
  }
  function color(name, value) {
    if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) {
      document.documentElement.style.setProperty(name, value);
    }
  }
  /** Seconds into the scene for a share of its length, never past the last half second. */
  function at(share) {
    return Math.max(0, Math.min(dur - 0.5, dur * share));
  }
  /** Words of one element come in one after another from the right (RTL motion). */
  function rise(spans, start, step, opts) {
    var o = opts || {};
    spans.forEach(function (span, i) {
      tl.fromTo(
        span,
        { opacity: 0, x: o.x == null ? 0 : o.x, y: o.y == null ? 30 : o.y },
        { opacity: 1, x: 0, y: 0, duration: o.duration || 0.45, ease: o.ease || 'power3.out' },
        start + i * step,
      );
    });
    return start + spans.length * step;
  }
  /** Whole element slides in from the right. */
  function enter(node, start, opts) {
    var o = opts || {};
    tl.fromTo(
      node,
      { opacity: 0, x: o.x == null ? 60 : o.x, y: o.y || 0 },
      { opacity: 1, x: 0, y: 0, duration: o.duration || 0.6, ease: o.ease || 'power3.out' },
      start,
    );
  }

  function captions() {
    var raw = [];
    try {
      raw = JSON.parse(String(V.hfWords || '[]'));
    } catch (_e) {
      raw = [];
    }
    if (!(Number(V.hfCaptions) === 1) || !Array.isArray(raw) || raw.length === 0) return;
    var css = getComputedStyle(document.documentElement);
    var on = {
      backgroundColor: css.getPropertyValue('--accent').trim(),
      color: css.getPropertyValue('--bg').trim(),
    };
    var off = { backgroundColor: 'rgba(0,0,0,0.45)', color: css.getPropertyValue('--fg').trim() };
    var box = el('div', '', document.getElementById('root'));
    box.id = 'hf-cap';
    var size = 5;
    for (var p = 0; p * size < raw.length; p++) {
      var slice = raw.slice(p * size, p * size + size);
      var page = el('div', 'page', box);
      var spans = [];
      slice.forEach(function (item) {
        var span = el('span', 'w' + (LATIN.test(item[0]) ? ' latin' : ''), page);
        span.textContent = digits(item[0]);
        spans.push(span);
      });
      var first = Number(slice[0][1]) || 0;
      var next = raw[(p + 1) * size];
      var last = next ? Number(next[1]) : Number(slice[slice.length - 1][2]) + 0.4;
      tl.set(page, { opacity: 1 }, first).set(page, { opacity: 0 }, Math.min(dur, last));
      spans.forEach(function (span, i) {
        var s = Number(slice[i][1]) || first;
        var e = Number(slice[i][2]) || s + 0.3;
        tl.set(span, on, s).set(span, off, Math.max(s + 0.05, e));
      });
    }
  }

  function done(opts) {
    var o = opts || {};
    var stage = document.getElementById('stage');
    if (stage && !o.noFade) {
      tl.fromTo(stage, { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'none' }, 0);
      tl.to(stage, { opacity: 0, duration: 0.3, ease: 'none' }, dur - 0.3);
    }
    captions();
    tl.to({}, { duration: 0.001 }, dur - 0.001);
    window.__timelines = window.__timelines || {};
    window.__timelines['main'] = tl;
    tl.seek(0);
  }

  if (Number(V.hfCaptions) === 1) {
    document.documentElement.style.setProperty('--cap', '20vmin');
  }
  color('--accent', V.accent);
  color('--bg', V.background);

  window.HF = {
    v: V,
    dur: dur,
    tl: tl,
    fa: toFa,
    ascii: toAscii,
    num: num,
    digits: digits,
    list: list,
    nums: nums,
    text: text,
    words: words,
    dirOf: dirOf,
    el: el,
    at: at,
    rise: rise,
    enter: enter,
    color: color,
    done: done,
  };
})();
