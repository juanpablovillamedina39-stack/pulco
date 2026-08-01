/* ============================================================
   Pulcro · corrector de ortografía, gramática y estilo
   ------------------------------------------------------------
   - Corrección: API pública de LanguageTool (gratis, sin clave).
   - Reescrituras: opcionales con Claude u OpenAI (clave del usuario).
   - Todo corre en el navegador. Nada se guarda en ningún servidor.
   ============================================================ */

(function (global) {
  'use strict';

  /* ---------------------------------------------------------
     1. Constantes
     --------------------------------------------------------- */

  var LT_ENDPOINT = 'https://api.languagetool.org/v2/check';
  var MAX_CHARS = 18000;          // límite cómodo de la API gratuita (20 000)
  var DEBOUNCE_MS = 1600;

  var STORE = {
    settings: 'pulcro.settings.v1',
    dict: 'pulcro.dict.v1',
    stats: 'pulcro.stats.v1'
  };

  var STYLES = [
    {
      id: 'natural',
      name: 'Corregido natural',
      desc: 'Igual que lo escribiste, pero bien escrito.',
      prompt: 'Corrige la ortografía, la gramática y la puntuación. Respeta al máximo las palabras y el tono originales: no reescribas, solo arregla.'
    },
    {
      id: 'corto',
      name: 'Más corto y directo',
      desc: 'Menos palabras, misma idea.',
      prompt: 'Reescríbelo más corto y directo. Elimina muletillas, rodeos y palabras de relleno. Máximo el 60 % de la extensión original. Que se entienda a la primera.'
    },
    {
      id: 'gancho',
      name: 'Con gancho',
      desc: 'Que enganche en los primeros segundos.',
      prompt: 'Reescríbelo con gancho para redes sociales: la primera frase debe generar curiosidad o tensión y obligar a seguir leyendo. Tono de creador de contenido, nada de exageraciones falsas ni clickbait vacío. Sin emojis ni hashtags.'
    },
    {
      id: 'profesional',
      name: 'Profesional',
      desc: 'Para clientes, correos y propuestas.',
      prompt: 'Reescríbelo en registro profesional y claro: sin jerga, sin coloquialismos, sin emojis. Serio pero cercano, nunca acartonado.'
    },
    {
      id: 'cercano',
      name: 'Cercano',
      desc: 'Como si se lo contaras a un amigo.',
      prompt: 'Reescríbelo en tono cercano y conversacional, tuteando y con frases cortas, como si se lo explicaras a un amigo. Natural, sin sonar infantil.'
    },
    {
      id: 'pregunta',
      name: 'Pregunta para video',
      desc: 'Texto corto para poner en pantalla.',
      prompt: 'Conviértelo en una pregunta breve y potente para mostrar sobre un video: máximo 90 caracteres, con los signos ¿ ? bien puestos, fácil de leer de un vistazo. Devuelve solo la pregunta.'
    }
  ];

  var AI_SYSTEM =
    'Eres un corrector y editor de textos en español. Devuelves ÚNICAMENTE el texto final, ' +
    'sin comillas, sin explicaciones, sin encabezados y sin comentarios. ' +
    'Conservas siempre el idioma, el significado y la intención del original, y corriges ' +
    'cualquier error de ortografía, tildes, gramática o puntuación.';

  var PROVIDER_NAME = {
    gemini: 'IA · Gemini',
    anthropic: 'IA · Claude',
    openai: 'IA · OpenAI'
  };

  var DEFAULT_MODEL = {
    gemini: 'gemini-flash-latest',
    anthropic: 'claude-sonnet-5',
    openai: 'gpt-4o-mini'
  };

  // Claude Desktop admite enlaces claude:// con el prompt precargado (~14 000 caracteres).
  var CLAUDE_LINK_MAX = 14000;

  /* ---------------------------------------------------------
     2. Utilidades puras (probadas con Node en /test)
     --------------------------------------------------------- */

  /** Prompt que se le manda al modelo (o se precarga en Claude). */
  function buildPrompt(style, text) {
    return style.prompt + '\n\nTexto original:\n"""\n' + text + '\n"""';
  }

  /** Enlace profundo que abre Claude Desktop con el encargo ya escrito. */
  function buildClaudeLink(style, text) {
    var prompt = AI_SYSTEM + '\n\n' + buildPrompt(style, text);
    if (prompt.length > CLAUDE_LINK_MAX) prompt = prompt.slice(0, CLAUDE_LINK_MAX - 1) + '…';
    return { url: 'claude://claude.ai/new?q=' + encodeURIComponent(prompt), prompt: prompt };
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function countWords(text) {
    var m = String(text).trim().match(/[\p{L}\p{N}'’-]+/gu);
    return m ? m.length : 0;
  }

  /** Traduce una coincidencia de LanguageTool a nuestro formato interno. */
  function normalizeMatch(raw, index, text) {
    var rule = raw.rule || {};
    var cat = (rule.category && rule.category.id) || '';
    var issue = rule.issueType || '';
    var type = 'gram';

    if (issue === 'misspelling' || cat === 'TYPOS' || /^MORFOLOGIK|^HUNSPELL/.test(rule.id || '')) {
      type = 'spell';
    } else if (
      ['style', 'typographical', 'whitespace', 'register', 'locale-violation', 'redundancy'].indexOf(issue) > -1 ||
      ['STYLE', 'REDUNDANCY', 'TYPOGRAPHY', 'PUNCTUATION', 'COLLOQUIALISMS', 'MISC'].indexOf(cat) > -1
    ) {
      type = 'style';
    }

    var reps = (raw.replacements || [])
      .map(function (r) { return r.value; })
      .filter(function (v, i, arr) { return v != null && arr.indexOf(v) === i; })
      .slice(0, 5);

    return {
      id: 'm' + index,
      offset: raw.offset,
      length: raw.length,
      word: text.substr(raw.offset, raw.length),
      message: raw.message || 'Posible error.',
      short: raw.shortMessage || '',
      ruleId: rule.id || 'RULE',
      category: (rule.category && rule.category.name) || '',
      type: type,
      replacements: reps
    };
  }

  /** Ordena y elimina coincidencias solapadas o vacías. */
  function dedupeMatches(matches) {
    var sorted = matches
      .filter(function (m) { return m && m.length > 0; })
      .slice()
      .sort(function (a, b) { return a.offset - b.offset || b.length - a.length; });

    var out = [];
    var end = -1;
    for (var i = 0; i < sorted.length; i++) {
      if (sorted[i].offset >= end) {
        out.push(sorted[i]);
        end = sorted[i].offset + sorted[i].length;
      }
    }
    return out;
  }

  /** HTML de la capa de resaltado que se pinta detrás del textarea. */
  function buildHighlightHtml(text, matches) {
    var list = dedupeMatches(matches);
    var html = '';
    var last = 0;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      html += escapeHtml(text.slice(last, m.offset));
      html += '<mark class="hl hl--' + m.type + '" data-id="' + m.id + '">' +
        escapeHtml(text.substr(m.offset, m.length)) + '</mark>';
      last = m.offset + m.length;
    }
    html += escapeHtml(text.slice(last)) + '\n';
    return html;
  }

  /** Aplica la primera sugerencia de cada error: devuelve texto y HTML con los cambios marcados. */
  function buildFixed(text, matches) {
    var list = dedupeMatches(matches).filter(function (m) {
      return !m.ignored && m.replacements.length > 0;
    });
    var out = '';
    var html = '';
    var last = 0;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var rep = m.replacements[0];
      out += text.slice(last, m.offset);
      html += escapeHtml(text.slice(last, m.offset));
      out += rep;
      html += '<ins>' + escapeHtml(rep) + '</ins>';
      last = m.offset + m.length;
    }
    out += text.slice(last);
    html += escapeHtml(text.slice(last));
    return { text: out, html: html, applied: list.length };
  }

  /** Sustituye un tramo y recalcula los desplazamientos de los errores restantes. */
  function applyReplacement(text, matches, target, replacement) {
    var start = target.offset;
    var end = target.offset + target.length;
    var newText = text.slice(0, start) + replacement + text.slice(end);
    var delta = replacement.length - target.length;

    var rest = matches.filter(function (m) {
      if (m === target) return false;
      var mEnd = m.offset + m.length;
      return mEnd <= start || m.offset >= end;   // fuera del tramo tocado
    }).map(function (m) {
      if (m.offset >= end) {
        var copy = {};
        for (var k in m) { if (Object.prototype.hasOwnProperty.call(m, k)) copy[k] = m[k]; }
        copy.offset = m.offset + delta;
        return copy;
      }
      return m;
    });

    return { text: newText, matches: rest };
  }

  /**
   * Revisión rápida local (sin internet): detecta fallos típicos del español
   * que además son muy visibles en un texto sobre video.
   */
  function quickChecks(text) {
    var issues = [];
    if (!text.trim()) return issues;

    // 1. Signos de apertura ¿ ¡ que faltan
    var missing = missingOpeners(text);
    if (missing.length) {
      issues.push({
        id: 'openers',
        level: 'fix',
        title: 'Faltan signos de apertura',
        body: 'En español las preguntas y exclamaciones abren con <b>¿</b> o <b>¡</b>. Detecté ' +
          missing.length + (missing.length === 1 ? ' caso.' : ' casos.'),
        action: 'Añadirlos'
      });
    }

    // 2. Espacios dobles
    if (/[^\S\n\r]{2,}/.test(text)) {
      issues.push({
        id: 'spaces',
        level: 'fix',
        title: 'Espacios de más',
        body: 'Hay espacios dobles entre palabras.',
        action: 'Dejar uno solo'
      });
    }

    // 3. Signos repetidos
    if (/!{2,}|\?{2,}|\.{4,}/.test(text)) {
      issues.push({
        id: 'repeats',
        level: 'fix',
        title: 'Signos repetidos',
        body: 'Cosas como <b>!!!</b> o <b>???</b> restan seriedad. Con uno basta (o tres puntos suspensivos).',
        action: 'Dejar uno'
      });
    }

    // 4. Mayúsculas sostenidas
    var shout = text.match(/\b[\p{Lu}]{5,}\b/gu);
    if (shout && shout.length >= 2) {
      issues.push({
        id: 'caps',
        level: 'warn',
        title: 'Mayúsculas sostenidas',
        body: 'Escribir en mayúsculas se lee como gritar y cuesta más leerlo: ' +
          escapeHtml(shout.slice(0, 3).join(', ')) + '.'
      });
    }

    // 5. Frases largas para texto en pantalla
    var longest = text.split(/(?:[.!?…]+|\n)/)
      .map(function (s) { return s.trim(); })
      .sort(function (a, b) { return b.length - a.length; })[0] || '';
    if (longest.length > 110) {
      issues.push({
        id: 'long',
        level: 'warn',
        title: 'Frase muy larga',
        body: 'Tu frase más larga tiene <b>' + longest.length + '</b> caracteres. Para texto sobre un video, ' +
          'lo cómodo son menos de 90: parte la idea en dos.'
      });
    }

    return issues;
  }

  /** Posiciones donde debería ir un ¿ o un ¡ de apertura. */
  function missingOpeners(text) {
    var out = [];
    var start = 0;
    var i;

    function evaluate(from, to) {
      var frag = text.slice(from, to);
      var lead = frag.length - frag.replace(/^[\s"“«(]+/, '').length;
      var trimmed = frag.trim();
      if (!trimmed) return;
      var last = trimmed.replace(/[)"”»\s]+$/, '').slice(-1);
      if (last === '?' && trimmed.indexOf('¿') === -1) out.push({ pos: from + lead, ch: '¿' });
      if (last === '!' && trimmed.indexOf('¡') === -1) out.push({ pos: from + lead, ch: '¡' });
    }

    for (i = 0; i < text.length; i++) {
      var c = text[i];
      if (c === '\n' || c === '.' || c === '?' || c === '!' || c === '…') {
        // agrupa signos consecutivos (?!, ...)
        var j = i;
        while (j + 1 < text.length && '.?!…'.indexOf(text[j + 1]) > -1) j++;
        evaluate(start, j + 1);
        start = j + 1;
        i = j;
      }
    }
    if (start < text.length) evaluate(start, text.length);
    return out;
  }

  /** Aplica una de las correcciones rápidas locales. */
  function applyQuickFix(id, text) {
    if (id === 'spaces') return text.replace(/[^\S\n\r]{2,}/g, ' ');
    if (id === 'repeats') {
      return text
        .replace(/!{2,}/g, '!')
        .replace(/\?{2,}/g, '?')
        .replace(/¡{2,}/g, '¡')
        .replace(/¿{2,}/g, '¿')
        .replace(/\.{4,}/g, '…')
        .replace(/\.{3}/g, '…');
    }
    if (id === 'openers') {
      var list = missingOpeners(text);
      for (var i = list.length - 1; i >= 0; i--) {
        text = text.slice(0, list[i].pos) + list[i].ch + text.slice(list[i].pos);
      }
      return text;
    }
    return text;
  }

  /* ---------- reescrituras sin IA (modo básico) ---------- */

  var FILLERS = [
    'la verdad es que', 'en realidad', 'realmente', 'básicamente', 'basicamente',
    'prácticamente', 'practicamente', 'simplemente', 'obviamente', 'como que',
    'de alguna manera', 'por así decirlo', 'cabe destacar que', 'es importante mencionar que',
    'en mi opinión personal', 'digamos que', 'o sea', 'la verdad', 'un poco'
  ];

  var SHORTER = [
    ['debido a que', 'porque'], ['dado que', 'porque'], ['a pesar de que', 'aunque'],
    ['con el fin de', 'para'], ['con el objetivo de', 'para'], ['en el caso de que', 'si'],
    ['a través de', 'con'], ['por medio de', 'con'], ['hacer uso de', 'usar'],
    ['llevar a cabo', 'hacer'], ['tener la posibilidad de', 'poder'],
    ['en la actualidad', 'hoy'], ['la mayor parte de', 'la mayoría de'],
    ['en relación con', 'sobre'], ['no obstante', 'pero'], ['sin embargo', 'pero'],
    ['de manera rápida', 'rápido'], ['de forma sencilla', 'fácil'], ['asimismo', 'además']
  ];

  var FORMAL = [
    ['chévere', 'excelente'], ['bacano', 'excelente'], ['súper', 'muy'], ['super', 'muy'],
    ['un montón de', 'muchos'], ['un chorro de', 'muchos'], ['re ', 'muy '],
    ['ok', 'de acuerdo'], ['okey', 'de acuerdo'], ['porfa', 'por favor'],
    ['pa que', 'para que'], ['pa ', 'para '], ['bro', ''], ['parce', ''],
    ['cosas', 'aspectos'], ['un poco', 'ligeramente']
  ];

  var HOOKS = [
    'Esto casi nadie lo hace:',
    'Si editas videos, guarda esto:',
    'Nadie te lo dice, pero es así:',
    'Te lo resumo en una frase:',
    'Llevo años haciéndolo mal y hoy lo cambié:',
    'Antes de seguir editando, lee esto:'
  ];

  var COMBINING = new RegExp('[\\u0300-\\u036f]', 'g');

  function stripDiacritics(s) {
    if (s && s.normalize) return s.normalize('NFD').replace(COMBINING, '');
    return s;
  }

  function replaceAllCI(text, from, to) {
    var safe = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var pre = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]/.test(from) ? '\\b' : '';
    var post = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]$/.test(from) ? '\\b' : '';
    return text.replace(new RegExp(pre + safe + post, 'gi'), to);
  }

function tidySpaces(text) {
    return text
      .replace(/[^\S\n\r]{2,}/g, ' ')
      .replace(/[^\S\n\r]+([,.;:!?…])/g, '$1')
      .replace(/([,;:])(?:\s*\1)+/g, '$1')
      .replace(/,+\s*([.!?…])/g, '$1')
      .replace(/^[^\S\n\r]+|[^\S\n\r]+$/gm, '');
  }

  function upperFirst(s) {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  function localRewrite(styleId, text) {
    var t = text.trim();
    if (!t) return '';

    if (styleId === 'natural') return tidySpaces(t);

    if (styleId === 'corto') {
      var s = t;
      FILLERS.forEach(function (f) { s = replaceAllCI(s, f, ' '); });
      SHORTER.forEach(function (p) { s = replaceAllCI(s, p[0], p[1]); });
      s = tidySpaces(s).replace(/\s*,\s*,/g, ',');
      return upperFirst(s);
    }

    if (styleId === 'profesional') {
      var p = t;
      FORMAL.forEach(function (pair) { p = replaceAllCI(p, pair[0], pair[1]); });
      p = p.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '');
      p = p.replace(/!{1,}/g, '.').replace(/\.{2,}/g, '.');
      p = tidySpaces(p);
      p = upperFirst(p);
      if (!/[.?!…]$/.test(p)) p += '.';
      return p;
    }

    if (styleId === 'cercano') {
      var c = t;
      c = replaceAllCI(c, 'se recomienda', 'te recomiendo');
      c = replaceAllCI(c, 'es necesario', 'necesitas');
      c = replaceAllCI(c, 'se debe', 'tienes que');
      c = replaceAllCI(c, 'usted', 'tú');
      c = replaceAllCI(c, 'no obstante', 'pero');
      return upperFirst(tidySpaces(c));
    }

    if (styleId === 'gancho') {
      var hook = HOOKS[t.length % HOOKS.length];
      return hook + ' ' + upperFirst(tidySpaces(t));
    }

    if (styleId === 'pregunta') {
      var q = tidySpaces(t).replace(/^[¿¡]+|[?!]+$/g, '').trim();
      var first = stripDiacritics(q.split(/\s+/)[0] || '').toLowerCase();
      var interrogatives = ['que', 'como', 'cuando', 'donde', 'quien', 'cual', 'cuanto', 'por', 'para'];
      if (interrogatives.indexOf(first) > -1) return '¿' + upperFirst(q) + '?';
      return '¿' + upperFirst(q) + ', o me estoy equivocando?';
    }

    return t;
  }

  /* ---------------------------------------------------------
     3. Interfaz (solo en el navegador)
     --------------------------------------------------------- */

  function init() {
    var el = {};
    ['input', 'highlights', 'editor-wrap', 'lang', 'btn-check', 'btn-fix-all', 'btn-clear',
      'btn-paste', 'btn-theme', 'btn-settings', 'auto-check', 'errors-list', 'count-errors',
      'fixed-text', 'btn-copy-fixed', 'btn-use-fixed', 'style-grid', 'style-output', 'ai-badge',
      'm-words', 'm-chars', 'm-read', 'm-score', 'tips', 'modal', 'ai-provider', 'ai-key', 'mode-seg', 'mode-hint',
      'ai-model', 'btn-save-settings', 'toast', 's-checks', 's-errors', 's-words', 's-rate',
      'top-errors', 'dict-list', 'dict-count', 'btn-reset-stats'
    ].forEach(function (id) {
      el[id] = document.getElementById(id);
    });

    var state = {
      text: '',
      matches: [],
      checkedText: null,
      busy: false,
      timer: null,
      settings: load(STORE.settings, { provider: 'none', key: '', model: '', theme: 'dark' }),
      dict: load(STORE.dict, []),
      stats: load(STORE.stats, { checks: 0, errors: 0, words: 0, top: {} })
    };

    /* ---------- almacenamiento ---------- */
    function load(key, fallback) {
      try {
        var raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (e) { return fallback; }
    }
    function save(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* modo privado */ }
    }

    /* ---------- avisos ---------- */
    var toastTimer = null;
    function toast(msg, isError) {
      el.toast.textContent = msg;
      el.toast.className = 'toast' + (isError ? ' is-err' : '');
      el.toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { el.toast.hidden = true; }, 2600);
    }

    function copy(text, label, silent) {
      function done() { if (!silent) toast((label || 'Texto') + ' copiado'); }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else { fallback(); }
      function fallback() {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); }
        catch (e) { toast('No pude copiar, hazlo a mano', true); }
        document.body.removeChild(ta);
      }
    }

    /* ---------- tema ---------- */
    function applyTheme(theme) {
      document.documentElement.setAttribute('data-theme', theme);
      state.settings.theme = theme;
      save(STORE.settings, state.settings);
    }
    applyTheme(state.settings.theme || 'dark');

    el['btn-theme'].addEventListener('click', function () {
      applyTheme(state.settings.theme === 'dark' ? 'light' : 'dark');
    });

    /* ---------- ajustes de IA ---------- */
    function aiReady() {
      return state.settings.provider !== 'none' && !!state.settings.key;
    }
    function refreshAiBadge() {
      if (aiReady()) {
        el['ai-badge'].textContent = PROVIDER_NAME[state.settings.provider] || 'IA';
        el['ai-badge'].className = 'badge badge--on';
      } else {
        el['ai-badge'].textContent = 'Modo básico';
        el['ai-badge'].className = 'badge badge--off';
      }
      refreshMode();
    }

    /* ---------- dónde se genera: aquí o en Claude ---------- */
    var mode = 'app';
    var segBtns = el['mode-seg'].querySelectorAll('.seg__btn');

    function refreshMode() {
      segBtns.forEach(function (b) { b.classList.toggle('is-active', b.dataset.mode === mode); });
      if (mode === 'claude') {
        el['mode-hint'].textContent = 'Abre Claude de escritorio con el texto y la instrucción ya escritos: ' +
          'usa tu suscripción y no gasta API. El encargo se copia también, por si prefieres pegarlo tú.';
      } else if (aiReady()) {
        el['mode-hint'].textContent = 'Las versiones se generan aquí mismo con ' +
          (PROVIDER_NAME[state.settings.provider] || 'IA').replace('IA · ', '') + '.';
      } else {
        el['mode-hint'].textContent = 'Modo básico con reglas locales. Para reescrituras de verdad y gratis: ' +
          'clave de Gemini en ⚙, o cambia a «Abrir en Claude».';
      }
    }

    el['mode-seg'].addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-mode]');
      if (!btn) return;
      mode = btn.dataset.mode;
      refreshMode();
    });

    function openModal() {
      el['ai-provider'].value = state.settings.provider || 'none';
      el['ai-key'].value = state.settings.key || '';
      el['ai-model'].value = state.settings.model || '';
      el.modal.hidden = false;
      el['ai-provider'].focus();
    }
    function closeModal() { el.modal.hidden = true; }

    el['btn-settings'].addEventListener('click', openModal);
    el.modal.addEventListener('click', function (ev) {
      if (ev.target.hasAttribute('data-close')) closeModal();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !el.modal.hidden) closeModal();
    });

    el['ai-provider'].addEventListener('change', function () {
      var suggested = DEFAULT_MODEL[this.value] || '';
      var current = el['ai-model'].value.trim();
      // Rellena el modelo si está vacío o si venía de otro proveedor.
      if (!current || Object.keys(DEFAULT_MODEL).some(function (p) { return DEFAULT_MODEL[p] === current; })) {
        el['ai-model'].value = suggested;
      }
    });

    el['btn-save-settings'].addEventListener('click', function () {
      state.settings.provider = el['ai-provider'].value;
      state.settings.key = el['ai-key'].value.trim();
      state.settings.model = el['ai-model'].value.trim() || DEFAULT_MODEL[state.settings.provider] || '';
      save(STORE.settings, state.settings);
      refreshAiBadge();
      closeModal();
      toast(aiReady() ? 'IA conectada' : 'Guardado en modo básico');
    });

    /* ---------- pestañas ---------- */
    var tabs = document.querySelectorAll('.tab');
    var panes = document.querySelectorAll('.tabpane');
    function showTab(name) {
      tabs.forEach(function (t) { t.classList.toggle('is-active', t.dataset.tab === name); });
      panes.forEach(function (p) { p.classList.toggle('is-active', p.dataset.pane === name); });
      if (name === 'stats') renderStats();
    }
    tabs.forEach(function (t) {
      t.addEventListener('click', function () { showTab(t.dataset.tab); });
    });

    /* ---------- editor ---------- */
    var lastGutter = -1;
    function syncScroll() {
      el.highlights.scrollTop = el.input.scrollTop;
      el.highlights.scrollLeft = el.input.scrollLeft;
      // El textarea pierde ancho cuando aparece su barra de desplazamiento:
      // le devolvemos ese hueco a la capa de resaltado para que todo cuadre.
      var gutter = el.input.offsetWidth - el.input.clientWidth;
      if (gutter !== lastGutter) {
        lastGutter = gutter;
        el.highlights.style.paddingRight = 'calc(var(--editor-pad) + ' + gutter + 'px)';
      }
    }

    function paintHighlights() {
      el.highlights.innerHTML = buildHighlightHtml(state.text, state.matches);
      syncScroll();
    }

    function updateMeter() {
      var words = countWords(state.text);
      el['m-words'].textContent = words;
      el['m-chars'].textContent = state.text.length;
      var seconds = Math.round((words / 200) * 60);
      el['m-read'].textContent = seconds < 60
        ? seconds + ' s'
        : Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s';

      var score = el['m-score'];
      if (state.checkedText === null || state.checkedText !== state.text) {
        score.textContent = 'Sin revisar';
        score.className = 'meter__score';
        return;
      }
      var n = state.matches.length;
      var ratio = words ? n / words : 0;
      if (n === 0) { score.textContent = 'Impecable'; score.className = 'meter__score is-good'; }
      else if (ratio < 0.08) { score.textContent = 'Casi listo · ' + n + (n === 1 ? ' detalle' : ' detalles'); score.className = 'meter__score is-mid'; }
      else { score.textContent = n + (n === 1 ? ' error' : ' errores'); score.className = 'meter__score is-bad'; }
    }

    function onInput() {
      state.text = el.input.value;
      if (state.matches.length) { state.matches = []; }
      paintHighlights();
      updateMeter();
      renderTips();
      el['btn-fix-all'].disabled = true;
      el['count-errors'].textContent = '0';
      el['count-errors'].classList.remove('is-hot');

      clearTimeout(state.timer);
      if (el['auto-check'].checked && state.text.trim().length > 2) {
        state.timer = setTimeout(function () { check(true); }, DEBOUNCE_MS);
      }
    }

    el.input.addEventListener('input', onInput);
    el.input.addEventListener('scroll', syncScroll);
    el.input.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); check(false); }
    });

    el['btn-clear'].addEventListener('click', function () {
      el.input.value = '';
      state.checkedText = null;
      onInput();
      renderErrors();
      renderFixed();
      el.input.focus();
    });

    el['btn-paste'].addEventListener('click', function () {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        toast('Tu navegador no deja pegar así: usa Ctrl + V', true);
        el.input.focus();
        return;
      }
      navigator.clipboard.readText().then(function (txt) {
        el.input.value = txt;
        onInput();
        check(false);
      }, function () {
        toast('No pude leer el portapapeles: usa Ctrl + V', true);
        el.input.focus();
      });
    });

    /* ---------- consejos rápidos ---------- */
    function renderTips() {
      var issues = quickChecks(state.text);
      if (!issues.length) { el.tips.hidden = true; el.tips.innerHTML = ''; return; }
      el.tips.hidden = false;
      el.tips.innerHTML = issues.map(function (i) {
        return '<div class="tip tip--' + i.level + '"><div><b>' + i.title + '</b> · ' + i.body +
          (i.action ? ' <button class="mini" data-fix="' + i.id + '">' + i.action + '</button>' : '') +
          '</div></div>';
      }).join('');
    }

    el.tips.addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-fix]');
      if (!btn) return;
      el.input.value = applyQuickFix(btn.dataset.fix, el.input.value);
      onInput();
      toast('Listo');
      check(false);
    });

    /* ---------- revisión con LanguageTool ---------- */
    function setBusy(on) {
      state.busy = on;
      var btn = el['btn-check'];
      btn.disabled = on;
      btn.querySelector('.btn__spin').hidden = !on;
      btn.querySelector('.btn__text').textContent = on ? 'Revisando…' : 'Revisar texto';
    }

    function check(silent) {
      var text = el.input.value;
      state.text = text;
      if (!text.trim()) { if (!silent) toast('Escribe algo primero', true); return; }
      if (text.length > MAX_CHARS) {
        toast('El texto supera los ' + MAX_CHARS + ' caracteres: revísalo por partes', true);
        return;
      }
      if (state.busy) return;
      setBusy(true);

      var body = new URLSearchParams();
      body.set('text', text);
      body.set('language', el.lang.value);
      body.set('enabledOnly', 'false');

      fetch(LT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: body.toString()
      }).then(function (res) {
        if (res.status === 429) throw new Error('rate');
        if (!res.ok) throw new Error('http ' + res.status);
        return res.json();
      }).then(function (data) {
        // Si el usuario siguió escribiendo, esta respuesta ya no sirve.
        if (el.input.value !== text) { setBusy(false); return; }
        var dict = state.dict.map(function (w) { return w.toLowerCase(); });
        state.matches = (data.matches || [])
          .map(function (raw, i) { return normalizeMatch(raw, i, text); })
          .filter(function (m) { return dict.indexOf(m.word.toLowerCase()) === -1; });
        state.checkedText = text;

        recordStats(text, state.matches);
        paintHighlights();
        updateMeter();
        renderErrors();
        renderFixed();
        setBusy(false);
        if (!silent && state.matches.length === 0) toast('Sin errores. Impecable.');
      }).catch(function (err) {
        setBusy(false);
        if (String(err.message) === 'rate') {
          toast('LanguageTool está limitando las peticiones. Espera unos segundos.', true);
        } else {
          toast('No pude conectar con el corrector. Revisa tu internet.', true);
        }
      });
    }

    el['btn-check'].addEventListener('click', function () { check(false); });

    /* ---------- tarjetas de error ---------- */
    var TYPE_LABEL = { spell: 'Ortografía', gram: 'Gramática', style: 'Estilo' };

    function contextHtml(m) {
      var from = Math.max(0, m.offset - 42);
      var to = Math.min(state.text.length, m.offset + m.length + 42);
      return (from > 0 ? '…' : '') +
        escapeHtml(state.text.slice(from, m.offset)) +
        '<mark>' + escapeHtml(state.text.substr(m.offset, m.length)) + '</mark>' +
        escapeHtml(state.text.slice(m.offset + m.length, to)) +
        (to < state.text.length ? '…' : '');
    }

    function renderErrors() {
      var list = dedupeMatches(state.matches);
      el['count-errors'].textContent = String(list.length);
      el['count-errors'].classList.toggle('is-hot', list.length > 0);
      el['btn-fix-all'].disabled = !list.some(function (m) { return m.replacements.length; });

      if (!list.length) {
        el['errors-list'].innerHTML = state.checkedText === state.text && state.text.trim()
          ? '<div class="empty empty--ok"><div class="empty__icon">✓</div>' +
            '<p class="empty__title">Todo en orden</p>' +
            '<p class="empty__sub">No encontré errores de ortografía ni de gramática.</p></div>'
          : '<div class="empty"><div class="empty__icon">✦</div>' +
            '<p class="empty__title">Aún no hay nada que revisar</p>' +
            '<p class="empty__sub">Escribe algo a la izquierda y pulsa <b>Revisar texto</b>.</p></div>';
        return;
      }

      el['errors-list'].innerHTML = list.map(function (m) {
        var sugs = m.replacements.length
          ? m.replacements.map(function (r, i) {
              return '<button class="sug" data-apply="' + m.id + '" data-i="' + i + '">' +
                escapeHtml(r || '(quitar)') + '</button>';
            }).join('')
          : '<span class="sug sug--empty">Sin sugerencia automática</span>';

        return '<article class="card card--' + m.type + '" data-card="' + m.id + '">' +
          '<div class="card__top"><span class="card__type">' + TYPE_LABEL[m.type] + '</span></div>' +
          '<p class="card__msg">' + escapeHtml(m.short || m.message) + '</p>' +
          '<div class="card__ctx">' + contextHtml(m) + '</div>' +
          '<div class="card__actions">' + sugs +
          (m.type === 'spell' ? '<button class="mini" data-dict="' + m.id + '">+ Mi diccionario</button>' : '') +
          '<button class="mini mini--last" data-ignore="' + m.id + '">Ignorar</button>' +
          '</div></article>';
      }).join('');
    }

    function findMatch(id) {
      for (var i = 0; i < state.matches.length; i++) {
        if (state.matches[i].id === id) return state.matches[i];
      }
      return null;
    }

    el['errors-list'].addEventListener('click', function (ev) {
      var apply = ev.target.closest('[data-apply]');
      var ignore = ev.target.closest('[data-ignore]');
      var dict = ev.target.closest('[data-dict]');

      if (apply) {
        var m = findMatch(apply.dataset.apply);
        if (!m) return;
        var rep = m.replacements[Number(apply.dataset.i) || 0];
        var res = applyReplacement(state.text, state.matches, m, rep);
        state.text = res.text;
        state.matches = res.matches;
        state.checkedText = res.text;
        el.input.value = state.text;
        refreshAfterEdit();
        return;
      }

      if (ignore) {
        var mi = findMatch(ignore.dataset.ignore);
        state.matches = state.matches.filter(function (x) { return x !== mi; });
        refreshAfterEdit();
        return;
      }

      if (dict) {
        var md = findMatch(dict.dataset.dict);
        if (!md) return;
        var w = md.word.toLowerCase();
        if (state.dict.indexOf(w) === -1) state.dict.push(w);
        save(STORE.dict, state.dict);
        state.matches = state.matches.filter(function (x) { return x.word.toLowerCase() !== w; });
        refreshAfterEdit();
        toast('«' + md.word + '» añadida a tu diccionario');
      }
    });

    function refreshAfterEdit() {
      paintHighlights();
      updateMeter();
      renderErrors();
      renderFixed();
      renderTips();
    }

    el['btn-fix-all'].addEventListener('click', function () {
      var result = buildFixed(state.text, state.matches);
      state.text = result.text;
      state.matches = [];
      state.checkedText = result.text;
      el.input.value = state.text;
      refreshAfterEdit();
      toast(result.applied + (result.applied === 1 ? ' corrección aplicada' : ' correcciones aplicadas'));
    });

    /* ---------- texto corregido ---------- */
    function renderFixed() {
      if (!state.text.trim()) {
        el['fixed-text'].innerHTML = '<p class="muted">Revisa tu texto para ver aquí la versión limpia.</p>';
        return;
      }
      var res = buildFixed(state.text, state.matches);
      el['fixed-text'].innerHTML = res.html || '<p class="muted">Sin contenido.</p>';
      el['fixed-text'].dataset.plain = res.text;
    }

    el['btn-copy-fixed'].addEventListener('click', function () {
      var t = el['fixed-text'].dataset.plain || '';
      if (!t.trim()) { toast('Todavía no hay texto corregido', true); return; }
      copy(t, 'Texto corregido');
    });

    el['btn-use-fixed'].addEventListener('click', function () {
      var t = el['fixed-text'].dataset.plain || '';
      if (!t.trim()) { toast('Todavía no hay texto corregido', true); return; }
      el.input.value = t;
      state.text = t;
      state.matches = [];
      state.checkedText = t;
      refreshAfterEdit();
      toast('Texto actualizado');
    });

    /* ---------- versiones alternativas ---------- */
    el['style-grid'].innerHTML = STYLES.map(function (s) {
      return '<button class="style-btn" type="button" data-style="' + s.id + '">' +
        '<b>' + s.name + '</b><span>' + s.desc + '</span></button>';
    }).join('') +
      '<button class="style-btn" type="button" data-style="__all"><b>Generar las 6</b>' +
      '<span>Todas las versiones de una vez.</span></button>';

    el['style-grid'].addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-style]');
      if (!btn) return;
      var id = btn.dataset.style;
      var base = (el['fixed-text'].dataset.plain || el.input.value || '').trim();
      if (!base) { toast('Escribe algo primero', true); return; }

      if (mode === 'claude') {
        if (id === '__all') { toast('En este modo elige un estilo concreto', true); return; }
        openInClaude(STYLES.filter(function (s) { return s.id === id; })[0], base);
        return;
      }

      if (id === '__all') {
        el['style-output'].innerHTML = '';
        STYLES.forEach(function (s) { runStyle(s, base); });
      } else {
        var style = STYLES.filter(function (s) { return s.id === id; })[0];
        runStyle(style, base);
      }
    });

    function openInClaude(style, base) {
      var link = buildClaudeLink(style, base);
      copy(link.prompt, 'Encargo', true);
      el['style-output'].innerHTML =
        '<div class="result"><div class="result__head">' +
        '<span class="result__title">' + style.name + ' · en Claude</span>' +
        '<button class="btn btn--ghost btn--sm" data-copy-prompt="1">Copiar encargo</button></div>' +
        '<div class="result__body">Abriendo Claude de escritorio con el texto listo. ' +
        'Si no se abre, instala la app o pega el encargo (ya está copiado) en claude.ai.</div></div>';
      el['style-output'].firstChild.dataset.prompt = link.prompt;
      try { window.location.href = link.url; }
      catch (e) { toast('No pude abrir Claude: el encargo quedó copiado', true); }
      toast('Encargo copiado · abriendo Claude');
    }

    function runStyle(style, base) {
      var boxId = 'res-' + style.id;
      var existing = document.getElementById(boxId);
      var html = '<div class="result__head">' +
        '<span class="result__title">' + style.name +
        (aiReady() ? '' : ' <span class="badge badge--off">básico</span>') + '</span>' +
        '<button class="btn btn--ghost btn--sm" data-copy="' + style.id + '">Copiar</button></div>' +
        '<div class="result__body is-loading">Generando…</div>';

      if (existing) { existing.innerHTML = html; }
      else {
        var node = document.createElement('div');
        node.className = 'result';
        node.id = boxId;
        node.innerHTML = html;
        el['style-output'].appendChild(node);
      }
      var box = document.getElementById(boxId);
      var body = box.querySelector('.result__body');

      if (!aiReady()) {
        var localText = localRewrite(style.id, base);
        body.classList.remove('is-loading');
        body.textContent = localText;
        box.dataset.plain = localText;
        return;
      }

      aiRewrite(style, base).then(function (out) {
        body.classList.remove('is-loading');
        body.textContent = out;
        box.dataset.plain = out;
      }).catch(function (err) {
        var fallbackText = localRewrite(style.id, base);
        body.classList.remove('is-loading');
        body.textContent = fallbackText;
        box.dataset.plain = fallbackText;
        box.querySelector('.result__title').innerHTML += ' <span class="badge badge--off">básico</span>';
        toast('IA no disponible (' + err.message + '). Te dejo la versión básica.', true);
      });
    }

    el['style-output'].addEventListener('click', function (ev) {
      var promptBtn = ev.target.closest('[data-copy-prompt]');
      if (promptBtn) {
        copy(promptBtn.closest('.result').dataset.prompt || '', 'Encargo');
        return;
      }
      var btn = ev.target.closest('[data-copy]');
      if (!btn) return;
      var box = document.getElementById('res-' + btn.dataset.copy);
      copy((box && box.dataset.plain) || '', 'Texto');
    });

    function aiRewrite(style, text) {
      var prompt = buildPrompt(style, text);
      var provider = state.settings.provider;
      var model = state.settings.model || DEFAULT_MODEL[provider] || '';

      if (provider === 'gemini') {
        return fetch(
          'https://generativelanguage.googleapis.com/v1beta/models/' +
          encodeURIComponent(model) + ':generateContent',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': state.settings.key },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: AI_SYSTEM }] },
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.7, maxOutputTokens: 2048 }
            })
          }
        ).then(readAi).then(function (data) {
          var cand = (data.candidates || [])[0] || {};
          var parts = (cand.content && cand.content.parts) || [];
          var out = parts.filter(function (p) { return p.text && !p.thought; })
            .map(function (p) { return p.text; }).join('').trim();
          return nonEmpty(out);
        });
      }

      if (provider === 'anthropic') {
        return fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': state.settings.key,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true'
          },
          body: JSON.stringify({
            model: model,
            max_tokens: 1200,
            system: AI_SYSTEM,
            messages: [{ role: 'user', content: prompt }]
          })
        }).then(readAi).then(function (data) {
          return nonEmpty((data.content || []).map(function (c) { return c.text || ''; }).join('').trim());
        });
      }

      return fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': 'Bearer ' + state.settings.key
        },
        body: JSON.stringify({
          model: model,
          temperature: 0.7,
          messages: [
            { role: 'system', content: AI_SYSTEM },
            { role: 'user', content: prompt }
          ]
        })
      }).then(readAi).then(function (data) {
        return nonEmpty(((data.choices && data.choices[0] && data.choices[0].message.content) || '').trim());
      });
    }

    function nonEmpty(txt) {
      if (!txt) throw new Error('respuesta vacía');
      return txt;
    }

    function readAi(res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          var msg = (data.error && (data.error.message || data.error.type)) || ('HTTP ' + res.status);
          throw new Error(String(msg).slice(0, 90));
        }
        return data;
      }, function () {
        throw new Error('HTTP ' + res.status);
      });
    }

    /* ---------- progreso ---------- */
    function recordStats(text, matches) {
      var s = state.stats;
      s.checks += 1;
      s.errors += matches.length;
      s.words += countWords(text);
      matches.forEach(function (m) {
        if (m.type === 'style') return;
        var key = (m.word || m.ruleId).toLowerCase().trim();
        if (!key || key.length > 40) return;
        if (!s.top[key]) s.top[key] = { n: 0, type: m.type, fix: '' };
        s.top[key].n += 1;
        if (m.replacements.length) s.top[key].fix = m.replacements[0];
      });
      var keys = Object.keys(s.top);
      if (keys.length > 400) {
        keys.sort(function (a, b) { return s.top[a].n - s.top[b].n; })
          .slice(0, keys.length - 400)
          .forEach(function (k) { delete s.top[k]; });
      }
      save(STORE.stats, s);
    }

    function renderStats() {
      var s = state.stats;
      el['s-checks'].textContent = s.checks;
      el['s-errors'].textContent = s.errors;
      el['s-words'].textContent = s.words;
      var rate = s.words ? Math.max(0, 100 - (s.errors / s.words) * 100) : 100;
      el['s-rate'].textContent = rate.toFixed(1) + '%';

      var top = Object.keys(s.top)
        .map(function (k) { return { word: k, n: s.top[k].n, fix: s.top[k].fix }; })
        .filter(function (x) { return x.n > 1; })
        .sort(function (a, b) { return b.n - a.n; })
        .slice(0, 8);

      if (!top.length) {
        el['top-errors'].innerHTML = '<p class="muted">Todavía no hay repeticiones. Cuando un mismo error te salga dos veces, aparecerá aquí.</p>';
      } else {
        var max = top[0].n;
        el['top-errors'].innerHTML = top.map(function (t) {
          return '<div class="te"><span class="te__bar" style="width:' + Math.round((t.n / max) * 100) + '%"></span>' +
            '<span class="te__word">' + escapeHtml(t.word) +
            (t.fix ? ' <i>→ ' + escapeHtml(t.fix) + '</i>' : '') + '</span>' +
            '<span class="te__n">' + t.n + '×</span></div>';
        }).join('');
      }

      el['dict-count'].textContent = state.dict.length ? '(' + state.dict.length + ')' : '';
      el['dict-list'].innerHTML = state.dict.length
        ? state.dict.map(function (w) {
            return '<span class="chip">' + escapeHtml(w) +
              '<button type="button" data-del="' + escapeHtml(w) + '" aria-label="Quitar">✕</button></span>';
          }).join('')
        : '<p class="muted">Aquí aparecerán las palabras que marques como correctas (marcas, nombres, jerga).</p>';
    }

    el['dict-list'].addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-del]');
      if (!btn) return;
      state.dict = state.dict.filter(function (w) { return w !== btn.dataset.del; });
      save(STORE.dict, state.dict);
      renderStats();
    });

    el['btn-reset-stats'].addEventListener('click', function () {
      if (!confirm('¿Borrar tus estadísticas y tu diccionario? Esto no se puede deshacer.')) return;
      state.stats = { checks: 0, errors: 0, words: 0, top: {} };
      state.dict = [];
      save(STORE.stats, state.stats);
      save(STORE.dict, state.dict);
      renderStats();
      toast('Datos borrados');
    });

    /* ---------- arranque ---------- */
    refreshAiBadge();
    renderStats();
    updateMeter();
    el.input.focus();
  }

  /* ---------------------------------------------------------
     4. Exportación
     --------------------------------------------------------- */

  var api = {
    buildPrompt: buildPrompt,
    buildClaudeLink: buildClaudeLink,
    escapeHtml: escapeHtml,
    countWords: countWords,
    normalizeMatch: normalizeMatch,
    dedupeMatches: dedupeMatches,
    buildHighlightHtml: buildHighlightHtml,
    buildFixed: buildFixed,
    applyReplacement: applyReplacement,
    quickChecks: quickChecks,
    missingOpeners: missingOpeners,
    applyQuickFix: applyQuickFix,
    localRewrite: localRewrite,
    tidySpaces: tidySpaces,
    STYLES: STYLES
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.Pulcro = api;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }

})(typeof window !== 'undefined' ? window : globalThis);
