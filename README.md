# Pulcro

**Corrector de ortografía, gramática y estilo en español.** Pegas un texto o una pregunta, te
señala los errores, te devuelve la versión limpia lista para copiar y te propone alternativas
en seis tonos distintos.

Hecho para quien escribe textos y preguntas sobre video y no quiere que se le cuele una tilde.

![estado](https://img.shields.io/badge/estado-estable-22d3ee) ![licencia](https://img.shields.io/badge/licencia-MIT-ff2e88) ![sin dependencias](https://img.shields.io/badge/dependencias-0-a855f7)

---

## Qué hace

| | |
|---|---|
| **Resalta los errores** | Ortografía en rosa, gramática en ámbar, estilo y puntuación en cian, subrayados sobre tu propio texto. |
| **Explica cada fallo** | Una tarjeta por error con el porqué, el contexto y las sugerencias en botones: pulsas y se aplica. |
| **Texto corregido** | Versión limpia con los cambios marcados en verde, botón de copiar y botón de "usar en el editor". |
| **Seis versiones alternativas** | Corregido natural · Más corto y directo · Con gancho · Profesional · Cercano · Pregunta para video. Con IA gratuita (Gemini), con tu suscripción de Claude, o con reglas locales. |
| **Revisión rápida del español** | Detecta los `¿` y `¡` que faltan, los espacios dobles, los `!!!` y las frases demasiado largas para leerlas en pantalla. Todo con arreglo de un clic y sin internet. |
| **Mi diccionario** | Marcas de fábrica, nombres y jerga que no quieres que te vuelva a señalar. |
| **Mi progreso** | Cuántas revisiones llevas, cuántos errores y **cuáles se te repiten**. Esa lista es la que de verdad te hace mejorar. |
| **Atajos** | `Ctrl + Enter` revisa. Revisión automática mientras escribes (se puede apagar). |

Modo claro y oscuro, y funciona igual de bien en el móvil.

---

## Cómo funciona por dentro

- **Ortografía y gramática:** [LanguageTool](https://languagetool.org), API pública y gratuita.
  Sin registro, sin clave, sin límite práctico para uso personal (unas 20 peticiones por minuto).
- **Reescrituras:** funcionan en *modo básico* con reglas locales. Con una clave de API
  (Gemini gratis, Claude u OpenAI) las genera un modelo de verdad, o puedes mandarlas a tu
  Claude de escritorio. Ver [la sección de abajo](#las-versiones-alternativas-tres-formas-de-generarlas).
- **Todo en el navegador:** no hay servidor, no hay base de datos. Tu texto, tu diccionario y tu
  clave viven en tu navegador (`localStorage`) y no se van a ninguna parte.

---

## Documentación

| Guía | Para qué |
|---|---|
| **[Subir a GitHub y publicar](docs/subir-a-github.md)** | Tres caminos (sin instalar nada, GitHub Desktop o terminal) y cómo activar Pages. |
| **[Conectar Gemini gratis](docs/conectar-gemini.md)** | Sacar la clave en AI Studio, pegarla, límites, privacidad y seguridad. |
| **[Problemas frecuentes](docs/problemas-frecuentes.md)** | 404 en Pages, errores de la API, límites, caché… |

## Publicarlo en GitHub Pages (versión corta)

```bash
cd pulcro
git init
git add .
git commit -m "Primera versión de Pulcro"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/pulcro.git
git push -u origin main
```

Luego, en GitHub: **Settings → Pages → Source**. Elige **GitHub Actions** (el flujo
`.github/workflows/pages.yml` ya viene incluido) o **Deploy from a branch** → `main` / `/ (root)`.
En un par de minutos tendrás tu app en `https://TU-USUARIO.github.io/pulcro/`.

> ¿No usas terminal? El [paso a paso completo](docs/subir-a-github.md) explica cómo hacerlo
> arrastrando los archivos desde el navegador.

### Usarlo en local

No necesita compilarse ni instalarse. Abre `index.html` con doble clic, o levanta un servidor
para evitar restricciones del navegador:

```bash
python3 -m http.server 8080
# luego abre http://localhost:8080
```

Consejo: guárdalo como marcador o instálalo desde Chrome con *Añadir a la pantalla de inicio*.

---

## Las versiones alternativas: tres formas de generarlas

La corrección ortográfica **siempre es gratis**. Lo que sigue es solo para las reescrituras.

### 1. Gemini con clave gratuita (recomendado)

Google regala una clave de API en [AI Studio](https://aistudio.google.com/apikey), sin tarjeta,
con un nivel gratuito para los modelos Flash. Es la forma de tener reescrituras de verdad
dentro de Pulcro sin pagar nada.

1. Saca la clave en AI Studio.
2. En Pulcro: **⚙ → Google · Gemini**, pega la clave, modelo `gemini-2.5-flash`.
3. Listo: el distintivo de *Versiones* pasa de "Modo básico" a "IA · Gemini".

Ojo con dos cosas: el nivel gratuito tiene límites de peticiones (AI Studio te muestra los tuyos
exactos), y Google puede usar lo que envíes por esa vía para mejorar sus productos. No le pases
textos confidenciales.

### 2. "Abrir en Claude" con tu suscripción (sin clave)

En la pestaña *Versiones*, cambia el selector a **Abrir en Claude**. Al pulsar un estilo, Pulcro
abre Claude Desktop con el texto y la instrucción ya escritos, usando tu suscripción de Claude:
cero coste de API. El encargo se copia al portapapeles a la vez, por si prefieres pegarlo en
claude.ai o si no tienes la app instalada.

Funciona con el esquema `claude://` que
[Claude Desktop documenta oficialmente](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link).
Requiere tener la app instalada, y el prompt se recorta a 14.000 caracteres.

> **Importante:** ni la suscripción de Claude ni la de Google AI Pro incluyen acceso a la API.
> Son productos distintos. Esta opción no "conecta" tu suscripción a la app: te lleva el trabajo
> a la app donde ya la pagas.

### 3. Claude u OpenAI por API (de pago)

- **Anthropic:** clave de [console.anthropic.com](https://console.anthropic.com).
  `claude-sonnet-5` (mejor calidad) o `claude-haiku-4-5-20251001` (más barato y rápido).
- **OpenAI:** clave de [platform.openai.com](https://platform.openai.com). `gpt-4o-mini`.

Se paga por uso. Para textos cortos como los de este proyecto el gasto es mínimo, pero es gasto.

### 4. Sin nada: modo básico

Si no configuras nada, las seis versiones se generan con reglas locales (quitar muletillas,
acortar conectores, plantillas de gancho…). Es limitado y lo dice claramente con la etiqueta
"básico", pero funciona sin internet.

---

En todos los casos la clave se guarda **solo en tu navegador** y las peticiones van directas al
proveedor. Aun así: no la escribas nunca en el código ni la subas al repositorio, y si la
compartes sin querer, revócala desde el panel del proveedor.

---

## Estructura

```
pulcro/
├── index.html                    # toda la interfaz
├── assets/
│   ├── styles.css                # tema oscuro/claro, sin frameworks
│   ├── app.js                    # motor de corrección + reescrituras
│   └── favicon.svg
├── docs/
│   ├── subir-a-github.md         # publicar paso a paso
│   ├── conectar-gemini.md        # clave gratuita de Google
│   └── problemas-frecuentes.md   # cuando algo falla
├── test/test.js                  # 28 pruebas del núcleo, sin dependencias
├── .github/workflows/pages.yml   # publicación automática en Pages
├── .nojekyll                     # que GitHub sirva los archivos tal cual
├── LICENSE
└── README.md
```

## Pruebas

```bash
npm test        # o simplemente: node test/test.js
```

Cubren el cálculo de posiciones al aplicar correcciones (lo más frágil del proyecto), el
escapado de HTML, la detección de `¿`/`¡`, las reescrituras locales y la construcción del
enlace a Claude Desktop.

---

## Ideas para más adelante

- Historial de textos revisados y comparación antes/después.
- Exportar los errores frecuentes a un PDF para estudiarlos.
- Atajo de sistema para revisar lo que haya en el portapapeles.
- Reglas propias (palabras que siempre escribes mal y su corrección automática).

## Licencia

MIT. Haz con él lo que quieras.
