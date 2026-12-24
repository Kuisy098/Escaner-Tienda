const $ = s => document.querySelector(s);
const vistas = document.querySelectorAll('main > section');
let productos = [], controles = null, sesion = 0, guardando = false;

// La URL y la clave viven solo en este teléfono, nunca en el código
function leerConfig() {
  try { return JSON.parse(localStorage.getItem('config')) || {}; } catch { return {}; }
}
let config = leerConfig();

function avisar(texto = '', error = false) {
  const a = $('#aviso');
  a.textContent = texto;
  a.className = error ? 'error' : '';
  a.hidden = !texto;
  if (texto) scrollTo(0, 0);
}

function ir(vista) {
  detenerCamara();
  avisar();
  vistas.forEach(s => s.hidden = s.id !== vista);
  if (vista === 'catalogo') cargarCatalogo();
  if (vista === 'ajustes') {
    $('#formAjustes').url.value = config.url || '';
    $('#formAjustes').clave.value = config.clave || '';
  }
}

async function api(accion, extra = {}) {
  if (!config.url) throw new Error('Primero configura la conexión en Ajustes.');
  const corte = new AbortController();
  const reloj = setTimeout(() => corte.abort(), 25000);
  let datos;
  try {
    // Sin encabezados propios: así Apps Script no requiere preflight CORS
    const r = await fetch(config.url, { method: 'POST', signal: corte.signal,
      body: JSON.stringify({ clave: config.clave, accion, ...extra }) });
    datos = await r.json();
  } catch {
    throw new Error('No hubo respuesta válida. Revisa tu internet, la URL y el acceso de la implementación, e intenta de nuevo.');
  } finally {
    clearTimeout(reloj);
  }
  if (!datos.ok) throw new Error(datos.error);
  return datos;
}

/* ---------- Cámara ---------- */
function detenerCamara() {
  sesion++;
  controles?.stop();
  controles = null;
}

async function escanear() {
  ir('scan');
  const actual = sesion;
  let anterior = '';
  try {
    if (!window.ZXingBrowser) throw new Error('No cargó el lector. Revisa tu internet y recarga.');
    const F = ZXingBrowser.BarcodeFormat;
    const formatos = [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E];
    const lector = new ZXingBrowser.BrowserMultiFormatOneDReader(undefined,
      { delayBetweenScanAttempts: 100, delayBetweenScanSuccess: 150 });
    const c = await lector.decodeFromConstraints(
      { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
      $('#video'),
      (resultado, _error, ctl) => {
        if (actual !== sesion) return ctl.stop();
        if (!resultado || !formatos.includes(resultado.getBarcodeFormat())) return;
        const codigo = resultado.getText();
        if (codigo !== anterior) { anterior = codigo; return; } // pide 2 lecturas iguales
        ctl.stop();
        procesar(codigo);
      });
    if (actual !== sesion) c.stop(); else controles = c;
  } catch (e) {
    if (actual !== sesion) return;
    ir('inicio');
    avisar(e.name === 'NotAllowedError'
      ? 'Safari no tiene permiso de cámara. Actívalo en el menú de la barra de direcciones y recarga.'
      : 'No se pudo abrir la cámara: ' + e.message, true);
  }
}

async function procesar(codigo) {
  ir('inicio');
  const actual = sesion;
  avisar('Código ' + codigo + '. Buscando en tu hoja…');
  $('#btnEscanear').disabled = true;
  try {
    const { producto } = await api('buscar', { codigo });
    if (actual !== sesion) return;
    if (producto) mostrarFicha(producto, 'Ya está registrado (leído: ' + codigo + ')');
    else {
      abrirRegistro(codigo);
      avisar('Código ' + codigo + ' nuevo. Completa sus datos.');
    }
  } catch (e) {
    if (actual === sesion) avisar('Código ' + codigo + ': ' + e.message, true);
  } finally {
    $('#btnEscanear').disabled = false;
  }
}

/* ---------- Ficha, registro y catálogo ---------- */
function crear(tag, texto) {
  const el = document.createElement(tag);
  el.textContent = texto; // textContent evita inyectar HTML desde la hoja
  return el;
}

function mostrarFicha(p, titulo) {
  ir('ficha');
  $('#fichaTitulo').textContent = titulo;
  const dl = document.createElement('dl');
  [['Código', 'codigo_barras'], ['Nombre', 'nombre'], ['Marca', 'marca'], ['Categoría', 'categoria'], ['Presentación', 'presentacion']]
    .forEach(([t, c]) => dl.append(crear('dt', t), crear('dd', p[c] || 'Sin dato')));
  $('#fichaDatos').replaceChildren(dl);
}

function abrirRegistro(codigo = '') {
  ir('registro');
  const f = $('#form');
  f.reset();
  f.codigo_barras.value = codigo;
  f.codigo_barras.readOnly = !!codigo;
}

async function guardar(evento) {
  evento.preventDefault();
  if (guardando) return;
  guardando = true;
  const boton = $('#btnGuardar');
  boton.disabled = true;
  boton.textContent = 'Guardando…';
  const actual = sesion;
  try {
    const r = await api('guardar', { producto: Object.fromEntries(new FormData($('#form'))) });
    if (!r.existe) productos.push(r.producto);
    if (actual !== sesion) return;
    if (r.existe) return mostrarFicha(r.producto, 'Ya estaba registrado');
    if (r.producto.codigo_barras) escanear(); else abrirRegistro(); // sigue con el próximo
    avisar('Guardado: ' + r.producto.nombre);
  } catch (e) {
    if (actual === sesion) avisar(e.message, true); // el formulario conserva lo escrito
  } finally {
    guardando = false;
    boton.disabled = false;
    boton.textContent = 'Guardar y seguir';
  }
}

function pintar() {
  const sinAcentos = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = sinAcentos($('#filtro').value.trim());
  const hallados = productos.filter(p => sinAcentos(p.nombre + ' ' + p.codigo_barras).includes(q));
  $('#total').textContent = hallados.length + ' productos';
  $('#lista').replaceChildren(...hallados.map(p => {
    const li = crear('li', p.nombre || 'Sin nombre');
    li.append(crear('small', [p.marca, p.presentacion, p.categoria].filter(Boolean).join(', ')),
      crear('small', p.codigo_barras || 'Sin código'));
    return li;
  }));
}

async function cargarCatalogo() {
  const actual = sesion;
  pintar();
  $('#total').textContent = 'Cargando…';
  try {
    productos = (await api('listar')).productos;
    if (actual === sesion) pintar();
  } catch (e) {
    if (actual !== sesion) return;
    pintar();
    avisar(e.message, true);
  }
}

/* ---------- Eventos ---------- */
document.querySelectorAll('[data-ir]').forEach(b => b.onclick = () => ir(b.dataset.ir));
$('#btnEscanear').onclick = escanear;
$('#btnOtro').onclick = escanear;
$('#btnManual').onclick = () => abrirRegistro();
$('#form').onsubmit = guardar;
$('#filtro').oninput = pintar;
$('#formAjustes').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  config = { url: f.url.value.trim(), clave: f.clave.value.trim() };
  avisar('Probando conexión…');
  try {
    productos = (await api('listar')).productos;
    localStorage.setItem('config', JSON.stringify(config));
    avisar('Conexión correcta. Hay ' + productos.length + ' productos.');
  } catch (err) {
    avisar(err.message, true);
  }
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !$('#scan').hidden) ir('inicio');
});
if (!config.url) ir('ajustes');
