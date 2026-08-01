/* Pruebas del núcleo de Pulcro. Sin dependencias: node test/test.js */

const assert = require('assert');
const P = require('../assets/app.js');

let passed = 0;
function t(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (err) {
    console.error('  ✗ ' + name + '\n    ' + err.message);
    process.exitCode = 1;
  }
}

/* Ayuda: crea una coincidencia como la devolvería LanguageTool. */
function ltMatch(text, word, replacements, issueType) {
  const offset = text.indexOf(word);
  if (offset < 0) throw new Error('La palabra «' + word + '» no está en el texto');
  return {
    offset,
    length: word.length,
    message: 'Posible error',
    shortMessage: 'Error',
    replacements: replacements.map((v) => ({ value: v })),
    rule: { id: 'TEST', issueType: issueType || 'misspelling', category: { id: 'TYPOS', name: 'Ortografía' } }
  };
}

console.log('\nutilidades');

t('escapeHtml neutraliza etiquetas', () => {
  assert.strictEqual(P.escapeHtml('<b>"a" & b</b>'), '&lt;b&gt;&quot;a&quot; &amp; b&lt;/b&gt;');
});

t('countWords cuenta palabras con tildes y ñ', () => {
  assert.strictEqual(P.countWords('El niño comió pan'), 4);
  assert.strictEqual(P.countWords('   '), 0);
  assert.strictEqual(P.countWords('uno, dos; tres.'), 3);
});

console.log('\nnormalización y solapamientos');

t('normalizeMatch clasifica ortografía', () => {
  const text = 'Ola mundo';
  const m = P.normalizeMatch(ltMatch(text, 'Ola', ['Hola']), 0, text);
  assert.strictEqual(m.type, 'spell');
  assert.strictEqual(m.word, 'Ola');
  assert.deepStrictEqual(m.replacements, ['Hola']);
});

t('normalizeMatch clasifica gramática', () => {
  const text = 'los casa';
  const raw = ltMatch(text, 'los casa', ['la casa'], 'grammar');
  raw.rule.category = { id: 'GRAMMAR', name: 'Gramática' };
  assert.strictEqual(P.normalizeMatch(raw, 0, text).type, 'gram');
});

t('dedupeMatches descarta solapados y vacíos', () => {
  const list = [
    { offset: 0, length: 3 },
    { offset: 2, length: 4 },   // solapa con el anterior
    { offset: 10, length: 0 },  // vacío
    { offset: 12, length: 2 }
  ];
  const out = P.dedupeMatches(list);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].offset, 0);
  assert.strictEqual(out[1].offset, 12);
});

console.log('\nresaltado y texto corregido');

t('buildHighlightHtml marca cada error en su sitio', () => {
  const text = 'Ola mundo';
  const m = [P.normalizeMatch(ltMatch(text, 'Ola', ['Hola']), 0, text)];
  const html = P.buildHighlightHtml(text, m);
  assert.ok(html.startsWith('<mark class="hl hl--spell" data-id="m0">Ola</mark>'));
  assert.ok(html.includes(' mundo'));
});

t('buildFixed aplica todas las primeras sugerencias', () => {
  const text = 'Ola, aver si nos vemos';
  const ms = [
    P.normalizeMatch(ltMatch(text, 'Ola', ['Hola']), 0, text),
    P.normalizeMatch(ltMatch(text, 'aver', ['a ver']), 1, text)
  ];
  const res = P.buildFixed(text, ms);
  assert.strictEqual(res.text, 'Hola, a ver si nos vemos');
  assert.strictEqual(res.applied, 2);
  assert.ok(res.html.includes('<ins>Hola</ins>'));
  assert.ok(res.html.includes('<ins>a ver</ins>'));
});

t('buildFixed respeta errores sin sugerencia', () => {
  const text = 'Ola raroo';
  const ms = [
    P.normalizeMatch(ltMatch(text, 'Ola', ['Hola']), 0, text),
    P.normalizeMatch(ltMatch(text, 'raroo', []), 1, text)
  ];
  assert.strictEqual(P.buildFixed(text, ms).text, 'Hola raroo');
});

t('buildFixed no rompe caracteres especiales', () => {
  const text = 'El niño & la <cámara> están aqui';
  const ms = [P.normalizeMatch(ltMatch(text, 'aqui', ['aquí']), 0, text)];
  const res = P.buildFixed(text, ms);
  assert.strictEqual(res.text, 'El niño & la <cámara> están aquí');
  assert.ok(res.html.includes('&lt;cámara&gt;'));
  assert.ok(!res.html.includes('<cámara>'));
});

console.log('\naplicar una corrección suelta');

t('applyReplacement recoloca los errores siguientes', () => {
  const text = 'Ola, aver si nos vemos';
  const ms = [
    P.normalizeMatch(ltMatch(text, 'Ola', ['Hola']), 0, text),
    P.normalizeMatch(ltMatch(text, 'aver', ['a ver']), 1, text)
  ];
  const res = P.applyReplacement(text, ms, ms[0], 'Hola');
  assert.strictEqual(res.text, 'Hola, aver si nos vemos');
  assert.strictEqual(res.matches.length, 1);
  // el segundo error debe seguir apuntando exactamente a «aver»
  const m = res.matches[0];
  assert.strictEqual(res.text.substr(m.offset, m.length), 'aver');
});

t('applyReplacement elimina errores dentro del tramo sustituido', () => {
  const text = 'esta mal escrito';
  const ms = [
    { id: 'a', offset: 0, length: 9, replacements: ['está mal'], word: 'esta mal' },
    { id: 'b', offset: 0, length: 4, replacements: ['está'], word: 'esta' }
  ];
  const res = P.applyReplacement(text, ms, ms[0], 'está mal');
  assert.strictEqual(res.matches.length, 0);
});

console.log('\nrevisión rápida en español');

t('missingOpeners detecta preguntas sin ¿', () => {
  const out = P.missingOpeners('Que opinas? Yo creo que si.');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].ch, '¿');
  assert.strictEqual(out[0].pos, 0);
});

t('missingOpeners ignora las que ya están bien', () => {
  assert.strictEqual(P.missingOpeners('¿Qué opinas? ¡Genial!').length, 0);
});

t('missingOpeners encuentra la segunda frase', () => {
  const text = '¿Qué opinas? Y esto te sirve?';
  const out = P.missingOpeners(text);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(text.slice(out[0].pos, out[0].pos + 1), 'Y');
});

t('applyQuickFix inserta los signos de apertura', () => {
  assert.strictEqual(P.applyQuickFix('openers', 'Que opinas?'), '¿Que opinas?');
  assert.strictEqual(
    P.applyQuickFix('openers', 'Hola. Vienes hoy? Genial!'),
    'Hola. ¿Vienes hoy? ¡Genial!'
  );
});

t('applyQuickFix limpia espacios y signos repetidos', () => {
  assert.strictEqual(P.applyQuickFix('spaces', 'hola    mundo  ya'), 'hola mundo ya');
  assert.strictEqual(P.applyQuickFix('spaces', 'linea1\n\nlinea2'), 'linea1\n\nlinea2');
  assert.strictEqual(P.applyQuickFix('repeats', 'En serio???'), 'En serio?');
  assert.strictEqual(P.applyQuickFix('repeats', 'Wow!!!! que bueno'), 'Wow! que bueno');
});

t('quickChecks avisa de lo importante', () => {
  const ids = P.quickChecks('Que opinas?  De verdad???').map((i) => i.id);
  assert.ok(ids.includes('openers'));
  assert.ok(ids.includes('spaces'));
  assert.ok(ids.includes('repeats'));
});

t('quickChecks no inventa avisos en un texto limpio', () => {
  assert.strictEqual(P.quickChecks('¿Qué opinas de este video? A mí me encantó.').length, 0);
});

console.log('\nreescrituras en modo básico');

t('hay seis estilos disponibles', () => {
  assert.strictEqual(P.STYLES.length, 6);
  assert.deepStrictEqual(
    P.STYLES.map((s) => s.id),
    ['natural', 'corto', 'gancho', 'profesional', 'cercano', 'pregunta']
  );
});

t('el estilo corto quita relleno', () => {
  const out = P.localRewrite('corto', 'La verdad es que esto es básicamente muy útil debido a que ahorra tiempo');
  assert.ok(!/b[áa]sicamente/i.test(out));
  assert.ok(out.includes('porque'));
  assert.ok(out.length < 'La verdad es que esto es básicamente muy útil debido a que ahorra tiempo'.length);
});

t('el estilo profesional cierra la frase', () => {
  const out = P.localRewrite('profesional', 'esto está súper chévere');
  assert.ok(/^E/.test(out));
  assert.ok(out.endsWith('.'));
  assert.ok(!/chévere/i.test(out));
});

t('el estilo pregunta usa los dos signos', () => {
  const out = P.localRewrite('pregunta', 'Qué programa usas para editar');
  assert.strictEqual(out, '¿Qué programa usas para editar?');
});

t('el estilo gancho antepone una frase', () => {
  const out = P.localRewrite('gancho', 'Edito en Premiere desde 2015');
  assert.ok(out.length > 'Edito en Premiere desde 2015'.length);
  assert.ok(out.includes('Edito en Premiere desde 2015'));
});

t('las reescrituras no rompen palabras que contienen otras', () => {
  // «pa » no debe cambiar dentro de «papa», ni «re » dentro de «sobre»
  const out = P.localRewrite('profesional', 'la papa sobre la mesa');
  assert.ok(out.toLowerCase().includes('papa'));
  assert.ok(out.toLowerCase().includes('sobre'));
});

t('localRewrite tolera texto vacío', () => {
  P.STYLES.forEach((s) => assert.strictEqual(P.localRewrite(s.id, '   '), ''));
});

console.log('\nenlace a Claude Desktop');

t('buildPrompt incluye la instrucción y el texto', () => {
  const style = P.STYLES[0];
  const out = P.buildPrompt(style, 'Ola mundo');
  assert.ok(out.includes(style.prompt));
  assert.ok(out.includes('Ola mundo'));
});

t('buildClaudeLink genera un enlace válido y codificado', () => {
  const link = P.buildClaudeLink(P.STYLES[5], '¿Que opinas de esto?');
  assert.ok(link.url.startsWith('claude://claude.ai/new?q='));
  assert.ok(!/[ \n"]/.test(link.url));                       // todo codificado
  const decoded = decodeURIComponent(link.url.split('?q=')[1]);
  assert.strictEqual(decoded, link.prompt);
  assert.ok(decoded.includes('¿Que opinas de esto?'));
});

t('buildClaudeLink recorta los textos larguísimos', () => {
  const link = P.buildClaudeLink(P.STYLES[0], 'a'.repeat(20000));
  assert.ok(link.prompt.length <= 14000, String(link.prompt.length));
  assert.ok(link.prompt.endsWith('…'));
});

console.log('\n' + passed + ' pruebas superadas\n');
