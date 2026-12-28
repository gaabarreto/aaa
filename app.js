/* =========================================================================
   DataCheck Vzla - app.js
   Puerto modular de la maqueta original. Estructura:
     1. ESTADO GLOBAL
     2. INGESTA DE DATOS (maestros base + carga manual de Excel)
     3. PERFIL DE ASESOR
     4. NAVEGACIÓN Y CAPTURA (cliente -> categoría -> sublínea -> productos)
     5. FILTROS Y VISUALIZADOR ANALYTICS (con fix Estado/Ciudad)
     6. GRÁFICOS (Chart.js)
     7. EXPORTACIÓN Y ADMINISTRACIÓN
     8. INICIALIZACIÓN
   ========================================================================= */

/* ============================== 1. ESTADO GLOBAL ============================== */
let rolActual = null; // ASESOR/DESARROLLADOR: submodo elegido dentro de la pantalla 0 (legado)
// Modo de trabajo de la visita, elegido en la pantalla 0: "PRECIOS" (Price Check) o
// "ANAQUEL" (Chequeo de Anaquel). Define a dónde lleva el botón de la pantalla de cliente.
let modoTrabajo = localStorage.getItem('modoTrabajo') || null;
let sesionTipo = null; // ADMIN/ASESOR/ANALYTICS: tipo de sesión del login (para el logo/logout)
let MAESTRO_PRODUCTOS = [];
let MAESTRO_VENDEDORES = [];
let MAESTRO_CLIENTES = [];
// Catálogo SURA (query de artículos): los SKU del Chequeo de Anaquel.
let MAESTRO_CATALOGO_SURA = []; // se lee de IndexedDB al iniciar (ver window.onload)
let registrosPreciosDB = JSON.parse(localStorage.getItem('registrosPrecios') || '[]');
let asesorInfo = JSON.parse(localStorage.getItem('asesorInfo') || 'null') || { codigo: "", nombre: "No configurado" };
let clienteActual = { cod: "", nombre: "", canal: "", region: "", estado: "", ciudad: "", fecha: "" };
let categoriaSeleccionada = "";
let sublineaSeleccionada = "";
let chartBarrasInstancia = null;
let chartSuraVsCompInstancia = null;
let chartSuraVsCompSizeInstancia = null;
let chartTendenciaInstancia = null;

// Normaliza texto para comparar filtros sin que fallen por tildes,
// mayúsculas/minúsculas o espacios de más (ej: registros viejos guardados
// antes de reordenar la maestra podían quedar con "Pañales " vs "PAÑALES").
function normTxt(v) {
  return (v || "").toString().trim().toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/* ==================== 1.2 ALMACENAMIENTO DEL DISPOSITIVO ====================
   localStorage da solo ~5 MB por página. Lo grande (fotos de productos y el
   Catálogo SURA) va a IndexedDB, que admite cientos de MB; lo pequeño sigue en
   localStorage. guardarLocal() libera espacio si se llena, para que guardar
   precios nunca falle por culpa de las fotos. */
const IDB_NOMBRE = "dataprice", IDB_ALMACEN = "kv";
let idbConexion = null;

function abrirIdb() {
  if (!idbConexion) {
    idbConexion = new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) { reject(new Error("IndexedDB no disponible")); return; }
      const req = indexedDB.open(IDB_NOMBRE, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(IDB_ALMACEN);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    idbConexion.catch(() => { idbConexion = null; });
  }
  return idbConexion;
}

async function idbOperacion(modo, operacion) {
  const db = await abrirIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_ALMACEN, modo);
    const req = operacion(tx.objectStore(IDB_ALMACEN));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
const idbGet = (clave) => idbOperacion("readonly", a => a.get(clave)).catch(() => undefined);
const idbSet = (clave, valor) => idbOperacion("readwrite", a => a.put(valor, clave));
const idbDel = (clave) => idbOperacion("readwrite", a => a.delete(clave)).catch(() => {});

const esClaveDeImagen = (clave) => clave.startsWith("imgProducto_");

function guardarLocal(clave, valor) {
  try {
    localStorage.setItem(clave, valor);
  } catch (err) {
    // Almacenamiento lleno: se borran las fotos guardadas a la antigua en localStorage
    // (se pueden volver a bajar de la nube) y se reintenta. Si aún no cabe, el error sigue.
    Object.keys(localStorage).filter(esClaveDeImagen).forEach(k => localStorage.removeItem(k));
    localStorage.setItem(clave, valor);
  }
}

// Versiones anteriores guardaban fotos y catálogo en localStorage: se mudan a IndexedDB.
async function migrarAlmacenamientoGrande() {
  for (const clave of Object.keys(localStorage)) {
    if (!esClaveDeImagen(clave) && clave !== "maestroCatalogoSura") continue;
    try {
      const valor = localStorage.getItem(clave);
      await idbSet(clave, clave === "maestroCatalogoSura" ? JSON.parse(valor) : valor);
    } catch (err) {
      if (!esClaveDeImagen(clave)) continue; // sin IndexedDB el catálogo se queda donde está
    }
    localStorage.removeItem(clave); // las fotos se liberan igual: están en la nube
  }
}

/* ==================== 1.5 MODAL DE MENSAJES (reemplaza alert/confirm) ====================
   Mismo look & feel que el modal "Guardado Localmente": ícono circular, título,
   texto y botón(es). mostrarAlerta() es async y se resuelve al cerrar; mostrarConfirmacion()
   se resuelve en true/false según el botón que el usuario presione.
   ------------------------------------------------------------------------------------- */
function _configurarModalMensaje({ titulo, texto, icono, colorFondo, colorTexto, textoConfirmar, colorBoton, mostrarCancelar }) {
  document.getElementById("modal-mensaje-titulo").textContent = titulo;
  document.getElementById("modal-mensaje-texto").textContent = texto;
  document.getElementById("modal-mensaje-icono").className = `w-16 h-16 rounded-full flex items-center justify-center mx-auto text-3xl ${colorFondo} ${colorTexto}`;
  document.getElementById("modal-mensaje-icono-fa").className = `fa-solid ${icono}`;
  const btnConfirmar = document.getElementById("modal-mensaje-btn-confirmar");
  btnConfirmar.textContent = textoConfirmar;
  btnConfirmar.className = `w-full text-white font-bold py-3 rounded-xl text-xs shadow transition ${colorBoton}`;
  document.getElementById("modal-mensaje-btn-cancelar").classList.toggle("hidden", !mostrarCancelar);
  document.getElementById("modal-mensaje").classList.remove("hidden");
}

function _cerrarModalMensaje() {
  document.getElementById("modal-mensaje").classList.add("hidden");
}

// Sustituto estilizado de alert(). Variantes: 'info' (azul), 'exito' (verde), 'advertencia' (ámbar), 'error' (rojo).
function mostrarAlerta(texto, variante = "info", titulo = null) {
  const estilos = {
    info: { icono: "fa-circle-info", colorFondo: "bg-blue-100", colorTexto: "text-blue-600", colorBoton: "bg-blue-600 hover:bg-blue-700", tituloDefault: "Aviso" },
    exito: { icono: "fa-circle-check", colorFondo: "bg-emerald-100", colorTexto: "text-emerald-600", colorBoton: "bg-emerald-600 hover:bg-emerald-700", tituloDefault: "Listo" },
    advertencia: { icono: "fa-triangle-exclamation", colorFondo: "bg-amber-100", colorTexto: "text-amber-600", colorBoton: "bg-amber-500 hover:bg-amber-600", tituloDefault: "Atención" },
    error: { icono: "fa-circle-exclamation", colorFondo: "bg-rose-100", colorTexto: "text-rose-600", colorBoton: "bg-rose-600 hover:bg-rose-700", tituloDefault: "Error" },
  };
  const e = estilos[variante] || estilos.info;
  return new Promise(resolve => {
    _configurarModalMensaje({ titulo: titulo || e.tituloDefault, texto, icono: e.icono, colorFondo: e.colorFondo, colorTexto: e.colorTexto, textoConfirmar: "Entendido", colorBoton: e.colorBoton, mostrarCancelar: false });
    document.getElementById("modal-mensaje-btn-confirmar").onclick = () => { _cerrarModalMensaje(); resolve(); };
  });
}

// Sustituto estilizado de confirm(). Resuelve true (confirmó) / false (canceló).
function mostrarConfirmacion(texto, opciones = {}) {
  const variante = opciones.variante || "advertencia";
  const estilos = {
    advertencia: { icono: "fa-triangle-exclamation", colorFondo: "bg-amber-100", colorTexto: "text-amber-600", colorBoton: "bg-amber-500 hover:bg-amber-600" },
    peligro: { icono: "fa-trash-can", colorFondo: "bg-rose-100", colorTexto: "text-rose-600", colorBoton: "bg-rose-600 hover:bg-rose-700" },
    info: { icono: "fa-flag-checkered", colorFondo: "bg-blue-100", colorTexto: "text-blue-600", colorBoton: "bg-blue-600 hover:bg-blue-700" },
  };
  const e = estilos[variante] || estilos.advertencia;
  return new Promise(resolve => {
    _configurarModalMensaje({
      titulo: opciones.titulo || "Confirmar",
      texto, icono: e.icono, colorFondo: e.colorFondo, colorTexto: e.colorTexto,
      textoConfirmar: opciones.textoConfirmar || "Confirmar", colorBoton: e.colorBoton, mostrarCancelar: true,
    });
    document.getElementById("modal-mensaje-btn-confirmar").onclick = () => { _cerrarModalMensaje(); resolve(true); };
    document.getElementById("modal-mensaje-btn-cancelar").onclick = () => { _cerrarModalMensaje(); resolve(false); };
  });
}

/* ============================== 2. INGESTA DE DATOS ==============================
   Ingesta base (fetch de data/*.json, generados desde Query_Customers_Salesman.xlsx
   y Data_Entry_Products.xlsx) + ingesta manual (Excel subido desde Administración).
   Ambas rutas normalizan al MISMO schema, así que Filtros/Gráficos/Captura nunca
   necesitan saber de dónde vinieron los datos.
   ------------------------------------------------------------------------------- */
async function cargarMaestrosBase() {
  const cacheProductos = localStorage.getItem('maestroProductos');
  const cacheClientes = localStorage.getItem('maestroClientes');
  const cacheVendedores = localStorage.getItem('maestroVendedores');

  const [productosFetch, clientesFetch, vendedoresFetch] = await Promise.all([
    cacheProductos ? null : fetch('./data/productos.json').then(r => r.json()),
    cacheClientes ? null : fetch('./data/clientes.json').then(r => r.json()),
    cacheVendedores ? null : fetch('./data/vendedores.json').then(r => r.json()),
  ]);

  MAESTRO_PRODUCTOS = cacheProductos ? JSON.parse(cacheProductos) : productosFetch;
  MAESTRO_CLIENTES = cacheClientes ? JSON.parse(cacheClientes) : clientesFetch;
  MAESTRO_VENDEDORES = cacheVendedores ? JSON.parse(cacheVendedores) : vendedoresFetch;
}

function cargarMaestroClientes(event) {
  const file = event.target.files[0]; if (!file) return; const reader = new FileReader();
  document.getElementById('status-clientes').textContent = "Cargando...";
  reader.onload = async function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const wb = XLSX.read(data, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws);
      if (rows.length > 0) {
        MAESTRO_CLIENTES = rows.map(r => ({
          cod: (r["CodigoCliente"] || "").toString().trim(),
          nombre: (r["DescripcionCliente"] || "").toString().trim(),
          region: (r["RegionCli"] || "").toString().trim(),
          estado: (r["DescripEstado"] || "").toString().trim(),
          ciudad: (r["ciudad"] || r["Ciudad"] || "").toString().trim(),
          canal: (r["Canal"] || "").toString().trim(),
          codVendedor: (r["CodVendedor"] || "").toString().trim(),
          nombreVendedor: (r["NombreVendedor"] || "").toString().trim(),
        })).filter(c => c.cod);
        guardarLocal('maestroClientes', JSON.stringify(MAESTRO_CLIENTES));

        // El mismo Excel de clientes trae Código/Nombre de cada vendedor
        // (columnas CodVendedor/NombreVendedor); se derivan los asesores
        // únicos de ahí para no depender de subir un segundo archivo.
        const vendedoresPorCod = new Map();
        MAESTRO_CLIENTES.forEach(c => {
          if (c.codVendedor && !vendedoresPorCod.has(c.codVendedor)) {
            vendedoresPorCod.set(c.codVendedor, { cod: c.codVendedor, nombre: c.nombreVendedor, canal: c.canal, region: c.region, zona: "" });
          }
        });
        MAESTRO_VENDEDORES = [...vendedoresPorCod.values()];
        guardarLocal('maestroVendedores', JSON.stringify(MAESTRO_VENDEDORES));

        const [syncClientes, syncVendedores] = await Promise.all([
          subirMaestroANube("clientes", MAESTRO_CLIENTES),
          subirMaestroANube("vendedores", MAESTRO_VENDEDORES),
        ]);
        const sufijo = (syncClientes && syncVendedores) ? " y sincronizados a todos los dispositivos." : " (solo en este dispositivo; revisa la configuración de Firebase).";
        document.getElementById('status-clientes').textContent = `¡Éxito! ${MAESTRO_CLIENTES.length} clientes y ${MAESTRO_VENDEDORES.length} asesores cargados${sufijo}`;
      } else {
        await mostrarAlerta("Formato incorrecto o vacío.", "error");
        document.getElementById('status-clientes').textContent = "";
      }
    } catch (err) {
      await mostrarAlerta("Error al leer el archivo: " + err.message, "error");
      document.getElementById('status-clientes').textContent = "";
    }
    event.target.value = "";
  }; reader.readAsArrayBuffer(file);
}

function cargarMaestroProductos(event) {
  const file = event.target.files[0]; if (!file) return; const reader = new FileReader();
  document.getElementById('status-productos').textContent = "Cargando...";
  reader.onload = async function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const wb = XLSX.read(data, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws);
      if (rows.length > 0) {
        MAESTRO_PRODUCTOS = rows.map(r => ({
          id: (r["ID"] ?? "").toString().trim(),
          producto: (r["Producto"] || "").toString().trim(),
          linea: (r["Linea"] || "").toString().trim(),
          sublinea: (r["Sublinea"] || "").toString().trim(),
          sizeReal: (r["Size Real"] || "").toString().trim(),
          marca: (r["Marca"] || "").toString().trim(),
          gama: (r["Gama"] || "").toString().trim(),
          identificador: (r["Identificador"] || "").toString().trim(),
          size: (r["Size Unificado"] || "").toString().trim(),
          tipo: (r["Tipo"] || "COMPETENCIA").toString().trim(),
          categoria: (r["Categoria"] || "GENERAL").toString().trim(),
          // Opcionales, para el escáner de código de barras (y pasar bultos a unidades).
          barrasUnidad: (r["Barras Unidad"] ?? "").toString().replace(/\D/g, ""),
          unidadesPorBulto: parseInt(r["Unidades por Bulto"], 10) || 0,
        })).filter(p => p.producto);
        guardarLocal('maestroProductos', JSON.stringify(MAESTRO_PRODUCTOS));
        const sincronizado = await subirMaestroANube("productos", MAESTRO_PRODUCTOS);
        document.getElementById('status-productos').textContent = `¡Éxito! ${MAESTRO_PRODUCTOS.length} productos cargados${sincronizado ? " y sincronizados a todos los dispositivos." : " (solo en este dispositivo; revisa la configuración de Firebase)."}`;
      } else {
        await mostrarAlerta("Formato incorrecto.", "error");
        document.getElementById('status-productos').textContent = "";
      }
    } catch (err) {
      await mostrarAlerta("Error al leer el archivo: " + err.message, "error");
      document.getElementById('status-productos').textContent = "";
    }
    event.target.value = "";
  }; reader.readAsArrayBuffer(file);
}

/* Catálogo SURA: el query de artículos (vwAcomArticulos). Se excluyen anulados,
   POP, material de empaque y granel. Las unidades por bulto salen del "1X12" de
   la descripción. Se agrupa por Categoría -> Línea. */
const CATEGORIAS_FUERA_DE_CATALOGO = new Set(["MATERIAL DE EMPAQUE NAC", "POP", "PRODUCTO A GRANEL"]);

// "1X12" -> 12; "1X4X12" (4 displays de 12) -> 48.
const PATRON_BULTO = /\b1\s*x\s*(\d+)(?:\s*x\s*(\d+))?\b/gi;
function unidadesPorBultoDeDescripcion(texto) {
  const coincidencias = [...(texto || "").matchAll(PATRON_BULTO)];
  if (!coincidencias.length) return 0;
  const [, a, b] = coincidencias[coincidencias.length - 1];
  return parseInt(a, 10) * (b ? parseInt(b, 10) : 1);
}

function convertirFilaCatalogo(r) {
  const anulado = r["Estatus_Anulado"] === true || ["TRUE", "1", "SI"].includes(String(r["Estatus_Anulado"]).trim().toUpperCase());
  const categoria = (r["Categoria"] || "").toString().trim();
  const producto = (r["Descripcion"] || "").toString().trim().replace(/\s+/g, " ");
  if (anulado || !producto || !categoria || CATEGORIAS_FUERA_DE_CATALOGO.has(normTxt(categoria))) return null;
  const codigo = (r["Codigo"] ?? "").toString().trim();
  return {
    id: codigo, codigo, producto,
    marca: (r["Marca"] || "").toString().trim(),
    categoria,
    sublinea: (r["Linea"] || "SIN LINEA").toString().trim(), // la Línea agrupa como una sublínea en la toma
    subLineaArticulo: (r["SubLinea"] || "").toString().trim(),
    size: (r["Color"] || "").toString().trim(), // en el query, "Color" trae la presentación (1L, 500ML...)
    tipo: "SURA",
    barrasUnidad: (r["CodBarraProducto"] ?? "").toString().replace(/\D/g, ""),
    unidadesPorBulto: unidadesPorBultoDeDescripcion(producto),
  };
}

function cargarCatalogoSura(event) {
  const file = event.target.files[0]; if (!file) return; const reader = new FileReader();
  const status = document.getElementById('status-catalogo');
  status.textContent = "Cargando...";
  reader.onload = async function (e) {
    try {
      const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
      const filas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
      if (!filas.length || !("Descripcion" in filas[0]) || !("CodBarraProducto" in filas[0])) {
        await mostrarAlerta("El archivo no parece el query de artículos: faltan las columnas Descripcion / CodBarraProducto.", "error");
        status.textContent = "";
        return;
      }
      MAESTRO_CATALOGO_SURA = filas.map(convertirFilaCatalogo).filter(Boolean);
      await idbSet("maestroCatalogoSura", MAESTRO_CATALOGO_SURA);
      const sincronizado = await subirMaestroANube("catalogoSura", MAESTRO_CATALOGO_SURA);
      const conCodigo = MAESTRO_CATALOGO_SURA.filter(p => p.barrasUnidad).length;
      status.textContent = `¡Éxito! ${MAESTRO_CATALOGO_SURA.length} artículos (${conCodigo} con código de barras, ${filas.length - MAESTRO_CATALOGO_SURA.length} excluidos)${sincronizado ? " y sincronizados a todos los dispositivos." : " (solo en este dispositivo; revisa la configuración de Firebase)."}`;
    } catch (err) {
      await mostrarAlerta("Error al leer el archivo: " + err.message, "error");
      status.textContent = "";
    }
    event.target.value = "";
  }; reader.readAsArrayBuffer(file);
}

function mostrarResumenCatalogo() {
  const el = document.getElementById('status-catalogo');
  if (el && !el.textContent) el.textContent = MAESTRO_CATALOGO_SURA.length ? `Cargado: ${MAESTRO_CATALOGO_SURA.length} artículos.` : "Aún no se ha cargado el catálogo.";
}

/* ============================== 3. PERFIL DE ASESOR ============================== */
function abrirModalAsesor() {
  document.getElementById('input-asesor-codigo').value = asesorInfo.codigo || "";
  document.getElementById('input-asesor-nombre').value = asesorInfo.nombre !== "No configurado" ? asesorInfo.nombre : "";
  document.getElementById('modal-config-asesor').classList.remove('hidden');
}

function actualizarInfoAsesorDOM() {
  document.getElementById('lbl-nombre-asesor').textContent = asesorInfo.nombre;
  document.getElementById('lbl-ruta-asesor').textContent = asesorInfo.codigo || "N/A";
}

function buscarVendedorPorCodigo() {
  const val = document.getElementById('input-asesor-codigo').value.trim().toUpperCase();
  if (val === RUTA_GENERAL_CODIGO) {
    document.getElementById('input-asesor-nombre').value = RUTA_GENERAL_NOMBRE;
    return;
  }
  const match = MAESTRO_VENDEDORES.find(v => v.cod.toUpperCase() === val);
  document.getElementById('input-asesor-nombre').value = match ? match.nombre : "";
}

async function guardarConfigAsesor() {
  const c = document.getElementById('input-asesor-codigo').value.trim().toUpperCase();
  const n = document.getElementById('input-asesor-nombre').value.trim();
  if (c && n) {
    asesorInfo = { codigo: c, nombre: n };
    guardarLocal('asesorInfo', JSON.stringify(asesorInfo));
    actualizarInfoAsesorDOM();
    document.getElementById('modal-config-asesor').classList.add('hidden');
    document.getElementById("input-search-cliente").value = "";
    document.getElementById("cod-cliente").value = "";
    document.getElementById("select-region").value = "";
    document.getElementById("select-estado").value = "";
    document.getElementById("select-ciudad").value = "";
  } else {
    await mostrarAlerta("Ingresa un código de vendedor válido y registrado en el Maestro.", "error");
  }
}

/* ===================== 3.5. LOGIN (Asesor por código / Admin / BI) =====================
   Login liviano sin contraseña: no hay backend, así que esto es solo
   enrutamiento de rol, no seguridad real.
     - Código de vendedor (existe en MAESTRO_VENDEDORES) -> entra directo como Asesor.
     - "intventascom"  -> Administrador: acceso a las 3 funciones (Asesor/Analytics/Admin).
     - "bigerensura"   -> Solo visualiza Analytics (BI).
   ------------------------------------------------------------------------------------- */
const USUARIO_ADMIN = "INTVENTASCOM";
const USUARIO_BI = "BIGERENSURA";
const RUTA_GENERAL_CODIGO = "INTCOMERCIAL001"; // código compartido de apoyo: ve la cartera COMPLETA de clientes
const RUTA_GENERAL_NOMBRE = "Asesor de Apoyo (Ruta General)";

function intentarLogin() {
  const input = document.getElementById('login-codigo');
  const errorEl = document.getElementById('login-error');
  const val = input.value.trim().toUpperCase();
  errorEl.classList.add('hidden');
  if (!val) return;

  if (val === USUARIO_ADMIN) {
    guardarLocal('sesionActiva', JSON.stringify({ tipo: 'ADMIN' }));
    sesionTipo = 'ADMIN';
    input.value = "";
    irADestinoTrasLogin(0);
    return;
  }

  if (val === USUARIO_BI) {
    guardarLocal('sesionActiva', JSON.stringify({ tipo: 'ANALYTICS' }));
    sesionTipo = 'ANALYTICS';
    input.value = "";
    irADestinoTrasLogin(5);
    return;
  }

  if (val === RUTA_GENERAL_CODIGO) {
    asesorInfo = { codigo: RUTA_GENERAL_CODIGO, nombre: RUTA_GENERAL_NOMBRE };
    guardarLocal('asesorInfo', JSON.stringify(asesorInfo));
    guardarLocal('sesionActiva', JSON.stringify({ tipo: 'ASESOR' }));
    actualizarInfoAsesorDOM();
    sesionTipo = 'ASESOR';
    input.value = "";
    irADestinoTrasLogin(0);
    return;
  }

  const vendedor = MAESTRO_VENDEDORES.find(v => v.cod.toUpperCase() === val);
  if (vendedor) {
    asesorInfo = { codigo: vendedor.cod, nombre: vendedor.nombre };
    guardarLocal('asesorInfo', JSON.stringify(asesorInfo));
    guardarLocal('sesionActiva', JSON.stringify({ tipo: 'ASESOR' }));
    actualizarInfoAsesorDOM();
    sesionTipo = 'ASESOR';
    input.value = "";
    irADestinoTrasLogin(0);
    return;
  }

  errorEl.textContent = "Código no reconocido. Verifica e intenta de nuevo.";
  errorEl.classList.remove('hidden');
}

function cerrarSesion() {
  localStorage.removeItem('sesionActiva');
  localStorage.removeItem('modoTrabajo');
  modoTrabajo = null;
  // Limpia también el asesor guardado en este dispositivo: si no se hiciera,
  // entrar luego como Administrador y usar la tarjeta "Modo Asesor" (en vez
  // de loguearse con un código) reutilizaría en silencio al ÚLTIMO asesor
  // configurado en este navegador, atribuyéndole mal las capturas nuevas.
  localStorage.removeItem('asesorInfo');
  asesorInfo = { codigo: "", nombre: "No configurado" };
  actualizarInfoAsesorDOM();
  sesionTipo = null;
  rolActual = null;
  goToScreen('login');
}

// Click en el logo: para Admin vuelve al selector de las 3 funciones; para
// Asesor/Analytics vuelve a su propia pantalla (no cierra sesión).
function irAInicioSesion() {
  if (sesionTipo === 'ADMIN') goToScreen(0);
  else if (sesionTipo === 'ASESOR') goToScreen(0);
  else if (sesionTipo === 'ANALYTICS') goToScreen(5);
  else goToScreen('login');
}

/* ===================== 4. NAVEGACIÓN Y CAPTURA ===================== */
/* Cada pantalla tiene su link (#analytics, #administracion, ...), así
   funcionan el botón "atrás" del navegador/teléfono y los favoritos.
   Escribir el link a mano NO salta los permisos: puedeVerPantalla() decide,
   y si no corresponde se devuelve al usuario a su pantalla de inicio. */
const RUTAS_PANTALLA = { login: "login", 0: "inicio", 1: "cliente", 2: "price-check", 4: "productos", 5: "analytics", 6: "administracion", 7: "anaquel" };
const PANTALLA_POR_RUTA = Object.fromEntries(Object.entries(RUTAS_PANTALLA).map(([id, ruta]) => [ruta, id === "login" ? "login" : Number(id)]));
let destinoTrasLogin = null; // pantalla pedida por link antes de iniciar sesión

function pantallaDeInicio() {
  if (sesionTipo === 'ADMIN') return 0;
  if (sesionTipo === 'ASESOR') return 0;
  if (sesionTipo === 'ANALYTICS') return 5;
  return "login";
}

function puedeVerPantalla(screenId) {
  if (screenId === "login") return !sesionTipo;
  if (!sesionTipo) return false;
  const capturaPermitida = sesionTipo === 'ASESOR' || sesionTipo === 'ADMIN';
  switch (screenId) {
    case 0: return capturaPermitida;
    case 6: return sesionTipo === 'ADMIN';
    case 5: return sesionTipo === 'ADMIN' || sesionTipo === 'ANALYTICS';
    case 1: return capturaPermitida && !!modoTrabajo;
    // Pantallas de captura: además requieren haber elegido cliente/sublínea.
    case 2: return capturaPermitida && !!clienteActual.cod && modoTrabajo === "PRECIOS";
    case 4: return capturaPermitida && !!clienteActual.cod && !!categoriaSeleccionada && !!sublineaSeleccionada;
    case 7: return capturaPermitida && !!clienteActual.cod && !!AnaquelModule.visitaActual && modoTrabajo === "ANAQUEL";
    default: return false;
  }
}

function pantallaDesdeHash() {
  const ruta = decodeURIComponent(window.location.hash.replace(/^#\/?/, "")).toLowerCase();
  return ruta in PANTALLA_POR_RUTA ? PANTALLA_POR_RUTA[ruta] : null;
}

// Link escrito a mano, favorito o botón atrás/adelante.
function navegarDesdeHash() {
  const pedida = pantallaDesdeHash();
  if (pedida === null) { goToScreen(pantallaDeInicio(), { reemplazar: true }); return; }
  if (puedeVerPantalla(pedida)) { goToScreen(pedida, { desdeHash: true }); return; }

  const inicio = pantallaDeInicio();
  if (!sesionTipo) {
    destinoTrasLogin = pedida;
    goToScreen("login", { reemplazar: true });
    const errorEl = document.getElementById('login-error');
    errorEl.textContent = "Inicia sesión para entrar a esa sección.";
    errorEl.classList.remove('hidden');
    return;
  }
  goToScreen(inicio, { reemplazar: true });
  // Pantallas de captura sin cliente elegido (ej. atrás/adelante tras cambiar de cliente) no son
  // un acceso indebido: solo se vuelve al inicio sin aviso.
  const rolNoPermitido = [5, 6].includes(pedida) || (sesionTipo === 'ANALYTICS' && [0, 1, 2, 4, 7].includes(pedida));
  if (rolNoPermitido) mostrarAlerta("No tienes acceso a esa sección. Te llevamos a tu pantalla de inicio.", "advertencia", "Acceso no permitido");
}

// Tras un login correcto: va a la pantalla pedida por link si el usuario puede verla.
function irADestinoTrasLogin(inicio) {
  const destino = destinoTrasLogin;
  destinoTrasLogin = null;
  goToScreen(destino !== null && puedeVerPantalla(destino) ? destino : inicio);
}

function goToScreen(screenId, opciones = {}) {
  if (!opciones.desdeHash) {
    const nuevoHash = "#" + RUTAS_PANTALLA[screenId];
    if (window.location.hash !== nuevoHash) {
      if (opciones.reemplazar) history.replaceState(null, "", nuevoHash);
      else history.pushState(null, "", nuevoHash);
    }
  }
  document.getElementById("modal-imagen-ampliada").classList.add("hidden");
  document.getElementById("toast").classList.add("hidden");
  if (escanerActivo || !document.getElementById("modal-escaner").classList.contains("hidden")) cerrarEscaner();
  ["login", 0, 1, 2, 4, 5, 6, 7].forEach(id => document.getElementById(`screen-${id}`).classList.add("hidden"));
  document.getElementById(`screen-${screenId}`).classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: 'smooth' });
  document.getElementById("btn-cerrar-sesion").classList.toggle("hidden", screenId === "login");

  if (screenId === 5) {
    document.getElementById("panel-cobertura-asesor").classList.toggle("hidden", sesionTipo !== 'ADMIN');
    document.getElementById("panel-cobertura-chequeo").classList.toggle("hidden", sesionTipo !== 'ADMIN');
    actualizarVisualizadorAnalytics();
    renderAnaliticaAnaquel();
    // Admin y BI ven los datos combinados de todos los asesores (nube en vivo).
    if (sesionTipo === 'ADMIN' || sesionTipo === 'ANALYTICS') { suscribirseAnalyticsEnVivo(); suscribirseChequeosEnVivo(); }
  } else {
    desuscribirseAnalyticsEnVivo();
    desuscribirseChequeosEnVivo();
  }

  pintarBarraModo(screenId);
  if (screenId === 0) pintarSeleccionDeModo();
  if (screenId === 1) pintarPantallaCliente();

  if (screenId === 6) {
    poblarSelectorImagenProductos();
    poblarSelectorOrdenCategorias();
    renderVistas();
    mostrarResumenCatalogo();
  }
}

function seleccionarModo(modo) {
  rolActual = modo;
  if (modo === 'PRECIOS' || modo === 'ANAQUEL') {
    modoTrabajo = modo;
    guardarLocal('modoTrabajo', modo);
    pintarPantallaCliente();
    if (!asesorInfo.codigo) abrirModalAsesor();
    goToScreen(1);
  } else {
    goToScreen(6);
  }
}

// La pantalla de cliente muestra un solo botón, el del modo elegido.
function pintarPantallaCliente() {
  const anaquel = modoTrabajo === "ANAQUEL";
  document.getElementById("btn-continuar-cliente-texto").textContent = anaquel ? "Iniciar Chequeo de Anaquel" : "Iniciar Price Check";
  document.getElementById("btn-continuar-cliente-icono").className = `fa-solid ${anaquel ? "fa-boxes-stacked" : "fa-tags"} text-xs`;
}

// Franja bajo el encabezado que dice en qué modo está el asesor.
function pintarBarraModo(screenId) {
  const barra = document.getElementById("barra-modo");
  const mostrar = !!modoTrabajo && [1, 2, 4, 7].includes(screenId);
  barra.classList.toggle("hidden", !mostrar);
  if (!mostrar) return;
  const anaquel = modoTrabajo === "ANAQUEL";
  barra.className = `${anaquel ? "bg-emerald-600" : "bg-blue-600"} text-white`;
  document.getElementById("barra-modo-icono").className = `fa-solid ${anaquel ? "fa-boxes-stacked" : "fa-tags"}`;
  document.getElementById("barra-modo-texto").textContent = anaquel ? "Estás en Chequeo de Anaquel" : "Estás en Price Check";
}

// Pantalla 0: el asesor solo ve los dos modos de trabajo; Analytics y Administración, solo el Administrador.
function pintarSeleccionDeModo() {
  const esAdmin = sesionTipo === 'ADMIN';
  document.querySelectorAll("#screen-0 .solo-admin").forEach(el => el.classList.toggle("hidden", !esAdmin));
  document.getElementById("grid-modos").className = `grid grid-cols-1 sm:grid-cols-2 ${esAdmin ? "lg:grid-cols-4" : "max-w-2xl mx-auto"} gap-6`;
}

function mostrarDropdownClientes() {
  document.getElementById("dropdown-clientes").classList.remove("hidden");
  filtrarClientesDropdown();
}

// Nivel 1 de autocompletado: la búsqueda queda acotada a la cartera del
// asesor activo (mismo codVendedor), replicando la ruta asignada.
function filtrarClientesDropdown() {
  if (!asesorInfo.codigo) {
    document.getElementById("dropdown-clientes").innerHTML = `<li class="px-4 py-2 text-xs text-rose-500 font-bold">Por favor configura tu código de vendedor arriba.</li>`;
    return;
  }
  const term = document.getElementById("input-search-cliente").value.toLowerCase();
  const ul = document.getElementById("dropdown-clientes");
  ul.innerHTML = "";

  // Ruta General: código de apoyo compartido, ve TODA la cartera de clientes
  // sin importar a qué vendedor esté asignada (para cubrir sucursales de otros).
  const esRutaGeneral = asesorInfo.codigo.toUpperCase() === RUTA_GENERAL_CODIGO;
  const matches = MAESTRO_CLIENTES.filter(c =>
    c.nombre.toLowerCase().includes(term) &&
    (esRutaGeneral || c.codVendedor.toUpperCase() === asesorInfo.codigo.toUpperCase())
  );

  if (matches.length === 0) {
    ul.innerHTML = `<li class="px-4 py-2 text-xs text-gray-400">Sin resultados en tu ruta...</li>`;
  } else {
    matches.slice(0, 50).forEach(c => {
      const li = document.createElement("li");
      li.className = "px-4 py-2 hover:bg-blue-50 cursor-pointer text-sm border-b border-gray-50";
      li.innerHTML = `<span class="font-bold text-gray-800">${c.nombre}</span> <span class="text-xs text-gray-400">(${c.region} - ${c.ciudad})</span>`;
      li.onclick = () => seleccionarCliente(c);
      ul.appendChild(li);
    });
  }
}

// Nivel 2 de autocompletado: al elegir un cliente, se completan Código,
// Canal, Región, Estado y Ciudad automáticamente.
function seleccionarCliente(cliente) {
  document.getElementById("input-search-cliente").value = cliente.nombre;
  document.getElementById("cod-cliente").value = cliente.cod;

  let cn = "Tradicional";
  const canalUpper = cliente.canal.toUpperCase();
  if (canalUpper.includes("CLAVE")) cn = "Cuentas Clave";
  else if (canalUpper.includes("ESPECIAL")) cn = "Clientes Especiales";
  document.getElementById("select-canal").value = cn;

  document.getElementById("select-region").value = cliente.region;
  document.getElementById("select-estado").value = cliente.estado;
  document.getElementById("select-ciudad").value = cliente.ciudad;

  document.getElementById("dropdown-clientes").classList.add("hidden");
}

// Lee el cliente elegido en la pantalla 1. Devuelve false si no se eligió ninguno.
async function leerClienteDelFormulario() {
  const codCliente = document.getElementById("cod-cliente").value.trim();
  // El código solo se llena al elegir un cliente del dropdown (seleccionarCliente).
  // Si está vacío, no se seleccionó ninguno: no se puede continuar.
  if (!codCliente) {
    await mostrarAlerta("Debes buscar y seleccionar un cliente de la lista antes de continuar.", "advertencia");
    document.getElementById("input-search-cliente").focus();
    return false;
  }
  clienteActual = {
    cod: codCliente,
    nombre: document.getElementById("input-search-cliente").value.trim(),
    canal: document.getElementById("select-canal").value,
    region: document.getElementById("select-region").value || "N/A",
    estado: document.getElementById("select-estado").value || "",
    ciudad: document.getElementById("select-ciudad").value || "",
    fecha: document.getElementById("fecha-captura").value || new Date().toISOString().split('T')[0],
  };
  return true;
}

async function iniciarCaptura() {
  if (!(await leerClienteDelFormulario())) return;
  document.getElementById("pc-buscar").value = "";
  renderCategoriasMenu();
  goToScreen(2);
}

async function iniciarChequeoAnaquel() {
  if (!(await leerClienteDelFormulario())) return;
  AnaquelModule.abrirParaClienteActual();
}

function continuarConCliente() {
  if (modoTrabajo === "ANAQUEL") iniciarChequeoAnaquel();
  else iniciarCaptura();
}

// "Cambiar Cliente": vuelve a la pantalla 1 con el buscador y los campos
// autocompletados en blanco, para elegir el siguiente cliente sin arrastrar
// los datos del anterior.
function cambiarCliente() {
  document.getElementById("input-search-cliente").value = "";
  document.getElementById("cod-cliente").value = "";
  document.getElementById("select-region").value = "";
  document.getElementById("select-estado").value = "";
  document.getElementById("select-ciudad").value = "";
  document.getElementById("dropdown-clientes").classList.add("hidden");
  goToScreen(1);
}

/* ------------------- Orden de visualización (Categorías/Sublíneas/Productos) -------------------
   El Administrador puede reordenar (arrastrar y soltar) cómo se listan las
   categorías, y dentro de cada categoría sus sublíneas, y dentro de cada
   sublínea sus productos. El orden guardado es solo una LISTA DE NOMBRES;
   cualquier categoría/sublínea/producto nuevo que no esté en esa lista
   (por una carga de maestro posterior) simplemente aparece al final.
   -------------------------------------------------------------------------------------------- */
let ORDEN_CATEGORIAS = [];
let ORDEN_SUBLINEAS = {}; // { [categoria]: [nombres...] }
let ORDEN_PRODUCTOS = {}; // { "categoria|sublinea": [nombres...] }

function ordenarConListaGuardada(nombresDisponibles, ordenGuardado) {
  const disponibles = new Set(nombresDisponibles);
  const conocidos = (ordenGuardado || []).filter(n => disponibles.has(n));
  const nuevos = nombresDisponibles.filter(n => !conocidos.includes(n));
  return [...conocidos, ...nuevos];
}

function obtenerCategoriasOrdenadas() {
  const set = [...new Set(MAESTRO_PRODUCTOS.map(p => p.categoria))].filter(Boolean);
  return ordenarConListaGuardada(set, ORDEN_CATEGORIAS);
}

function obtenerSublineasOrdenadas(categoria) {
  const set = [...new Set(MAESTRO_PRODUCTOS.filter(p => p.categoria === categoria).map(p => p.sublinea))].filter(Boolean);
  return ordenarConListaGuardada(set, ORDEN_SUBLINEAS[categoria]);
}

// Extrae el número de un "Size Real" como "160 UND" o "1.5 LT" para poder
// ordenar de mayor a menor; si no hay número reconocible, va al final.
// Extrae el número de un texto tipo "160 UND" o "1.5 LT" para poder ordenar
// de mayor a menor; si no hay número reconocible, va al final.
function numeroDeTexto(texto) {
  const match = (texto || "").toString().replace(",", ".").match(/[\d.]+/);
  return match ? parseFloat(match[0]) : -Infinity;
}

// Orden por defecto de productos dentro de una sublínea:
// 1) SURA antes que Competencia.
// 2) Dentro de cada grupo, Marca de mayor a menor (Z→A), sin importar la empresa.
// 3) Dentro de la misma marca, Size Unificado de mayor a menor.
function ordenAutomaticoProductos(lista) {
  return [...lista].sort((a, b) => {
    const rangoTipo = (p) => (p.tipo === "SURA" ? 0 : 1);
    const diffTipo = rangoTipo(a) - rangoTipo(b);
    if (diffTipo !== 0) return diffTipo;
    const diffMarca = (b.marca || "").localeCompare(a.marca || "", "es", { sensitivity: "base" });
    if (diffMarca !== 0) return diffMarca;
    return numeroDeTexto(b.size) - numeroDeTexto(a.size);
  });
}

function obtenerProductosOrdenados(categoria, sublinea) {
  const lista = MAESTRO_PRODUCTOS.filter(p => p.categoria === categoria && p.sublinea === sublinea);
  const ordenGuardado = ORDEN_PRODUCTOS[categoria + "|" + sublinea];
  // Si el Administrador ya reordenó esta sublínea a mano, se respeta ese
  // orden; si no, el orden por defecto es SURA/Competencia + Size Real.
  if (ordenGuardado && ordenGuardado.length) {
    const nombresOrdenados = ordenarConListaGuardada(lista.map(p => p.producto), ordenGuardado);
    const porNombre = new Map(lista.map(p => [p.producto, p]));
    return nombresOrdenados.map(n => porNombre.get(n)).filter(Boolean);
  }
  return ordenAutomaticoProductos(lista);
}

// Solo para mostrar (estilo CIMA): "ACONDICIONADOR DALAN 450 ML" -> "Acondicionador Dalan 450 ml".
// Siglas sin vocales (BBK, 3N) quedan en mayúsculas; los datos guardados no cambian.
const PALABRAS_MENORES = new Set(["de", "del", "la", "las", "el", "los", "en", "y", "con", "para", "sin", "a", "al", "por"]);
const UNIDADES_MEDIDA = new Set(["ml", "gr", "grs", "g", "kg", "lt", "lts", "l", "und", "unds", "un", "cm", "mt", "mts", "oz", "cc", "x"]);
function nombreLegible(texto) {
  return (texto || "").toString().trim().split(/\s+/).map((palabra, i) => {
    const min = palabra.toLowerCase();
    const numerica = min.match(/^([\d.,x]+)([a-zñ]*)$/);
    if (numerica && (!numerica[2] || UNIDADES_MEDIDA.has(numerica[2]))) return min; // 450ml, 1x50gr, 1.5
    if (/\d/.test(palabra) || /^([a-zñ]\.)+[a-zñ]?$/i.test(palabra)) return palabra.toUpperCase(); // 3N, C.A.
    if (UNIDADES_MEDIDA.has(min) && min.length > 1 && i > 0) return min; // "G" suelta es talla, no gramos
    if (i > 0 && PALABRAS_MENORES.has(min)) return min;
    if (!/[aeiouáéíóú]/i.test(palabra)) return palabra.toUpperCase(); // siglas: BBK
    return min.replace(/(^|[-(])(\p{L})/gu, (_, sep, letra) => sep + letra.toUpperCase()); // Ti-Suf
  }).join(" ");
}

/* ---------------- Price check (estilo CIMA) ----------------
   Una sola pantalla con la tarjeta del cliente y TODAS sus sublíneas
   (agrupadas por categoría), cada una con su estado para este cliente:
   "Hoy" (ya se tomó en esta visita), "Hace N días" o "Nunca". */
let priceCheckRefs = []; // índice -> {cat, sub}; evita meter nombres en los onclick

// Registros de la antigua pestaña "Inventario SURA" (reemplazada por el Chequeo de
// Anaquel): se siguen guardando en el histórico y saliendo en el Excel.
const esRegistroInventario = (r) => r.toma === "INVENTARIO";

function estadoSublineaParaCliente(cat, sub) {
  const fechas = registrosPreciosDB
    .filter(r => r.codCliente === clienteActual.cod && !esRegistroInventario(r)
      && normTxt(r.categoria) === normTxt(cat) && normTxt(r.sublinea) === normTxt(sub))
    .map(r => r.fecha).filter(Boolean).sort();
  if (!fechas.length) return { clave: "NUNCA", texto: "Nunca", clase: "text-amber-500" };
  const ultima = fechas[fechas.length - 1];
  if (ultima === clienteActual.fecha) return { clave: "HOY", texto: "Hoy", clase: "text-emerald-600" };
  const dias = Math.round((new Date(clienteActual.fecha) - new Date(ultima)) / 86400000);
  const texto = dias > 0 ? (dias === 1 ? "Ayer" : `Hace ${dias} días`) : ultima;
  return { clave: "ANTES", texto, clase: "text-slate-500" };
}

// [{ cat, subs: [...] }] de la toma de precios, en el orden en que se muestran.
const gruposDePrecios = () => categoriasParaToma().map(cat => ({ cat, subs: sublineasParaToma(cat) }));

function renderCategoriasMenu() {
  document.getElementById("pc-cliente-nombre").textContent = clienteActual.nombre;
  document.getElementById("pc-cliente-info").textContent = `${clienteActual.cod} · ${clienteActual.ciudad || clienteActual.region} · ${clienteActual.canal}`;
  const container = document.getElementById("container-categorias");
  priceCheckRefs = [];
  let total = 0, hechas = 0;
  let html = "";
  gruposDePrecios().forEach(({ cat, subs }) => {
    const filas = subs.map(sub => ({ sub, productos: productosParaToma(cat, sub).length }))
      .filter(f => f.productos > 0)
      .map(f => {
        const estado = estadoSublineaParaCliente(cat, f.sub);
        total++; if (estado.clave === "HOY") hechas++;
        return { ...f, estado };
      });
    if (!filas.length) return;
    // Las pendientes arriba; las ya tomadas hoy bajan al final del grupo.
    filas.sort((a, b) => (a.estado.clave === "HOY") - (b.estado.clave === "HOY"));
    html += `<div class="space-y-1.5">
      <p class="px-1 text-[10px] font-medium uppercase tracking-wider text-gray-400">${escHtml(cat)}</p>
      <div class="bg-white rounded-2xl shadow-sm divide-y divide-gray-100 overflow-hidden">` +
      filas.map(({ sub, estado, productos }) => {
        const i = priceCheckRefs.push({ cat, sub }) - 1;
        const hoy = estado.clave === "HOY";
        return `<button type="button" onclick="abrirSublineaPriceCheck(${i})" class="w-full text-left flex items-center justify-between gap-3 px-4 py-3.5 transition ${hoy ? "bg-emerald-50 ring-2 ring-inset ring-emerald-600 rounded-2xl" : "hover:bg-gray-50"}">
          <span class="min-w-0"><span class="block font-medium text-[15px] text-gray-900">${escHtml(nombreLegible(sub))}</span><span class="block text-xs text-gray-500 mt-0.5">${productos} producto${productos === 1 ? "" : "s"}</span></span>
          <span class="flex items-center gap-1.5 flex-shrink-0 text-xs font-medium ${estado.clase}">${hoy ? '<i class="fa-solid fa-circle-check"></i>' : ""}${estado.texto}</span>
        </button>`;
      }).join("") + `</div></div>`;
  });
  container.innerHTML = html || `<div class="bg-white rounded-2xl shadow-sm py-8 text-center text-xs text-gray-400 italic">No hay sublíneas activas para la toma.</div>`;
  document.getElementById("pc-te-tocan").textContent = `Te tocan ${total - hechas} de ${total}`;

  const busqueda = document.getElementById("pc-buscar").value.trim();
  document.getElementById("pc-buscar-limpiar").classList.toggle("hidden", !busqueda);
  document.getElementById("pc-titulo-lista").textContent = busqueda ? "Productos encontrados" : "Sublíneas";
  if (busqueda) renderBusquedaPriceCheck(busqueda);
}

/* Buscador de Price check: encuentra productos y muestra en qué sublínea están;
   tocar uno abre la sublínea completa y lo resalta. */
const MAX_RESULTADOS_BUSQUEDA = 40;

function renderBusquedaPriceCheck(busqueda) {
  const q = normTxt(busqueda);
  const resultados = [];
  gruposDePrecios().forEach(({ cat, subs }) => subs.forEach(sub => {
    productosParaToma(cat, sub).forEach(p => {
      const coincide = normTxt(p.producto).includes(q) || normTxt(p.marca).includes(q) || normTxt(p.size).includes(q) || (p.id && String(p.id) === busqueda);
      if (coincide) resultados.push({ cat, sub, p });
    });
  }));
  const container = document.getElementById("container-categorias");
  document.getElementById("pc-te-tocan").textContent = `${resultados.length} producto${resultados.length === 1 ? "" : "s"}`;
  if (!resultados.length) {
    container.innerHTML = `<div class="bg-white rounded-2xl shadow-sm py-8 px-4 text-center text-xs text-gray-400">No se encontró «${escHtml(busqueda)}».</div>`;
    return;
  }
  container.innerHTML = `<div class="bg-white rounded-2xl shadow-sm divide-y divide-gray-100 overflow-hidden">` +
    resultados.slice(0, MAX_RESULTADOS_BUSQUEDA).map(({ cat, sub, p }) => {
      const i = priceCheckRefs.push({ cat, sub, producto: p.producto }) - 1;
      const estado = estadoSublineaParaCliente(cat, sub);
      return `<button type="button" onclick="abrirSublineaPriceCheck(${i})" class="w-full text-left flex items-center justify-between gap-3 px-4 py-3 hover:bg-gray-50 transition">
        <span class="min-w-0">
          <span class="block text-sm font-medium text-gray-900">${escHtml(nombreLegible(tituloProducto(p)))}</span>
          <span class="block text-xs text-gray-500 mt-0.5"><i class="fa-regular fa-folder text-[10px] mr-1"></i>${escHtml(nombreLegible(sub))} · ${(n => `${n} producto${n === 1 ? "" : "s"}`)(productosParaToma(cat, sub).length)}</span>
        </span>
        <span class="flex items-center gap-1.5 flex-shrink-0 text-xs font-medium ${estado.clase}">${estado.clave === "HOY" ? '<i class="fa-solid fa-circle-check"></i>' : ""}${estado.texto}</span>
      </button>`;
    }).join("") + `</div>` +
    (resultados.length > MAX_RESULTADOS_BUSQUEDA ? `<p class="px-1 pt-2 text-[11px] text-gray-400">Mostrando ${MAX_RESULTADOS_BUSQUEDA} de ${resultados.length}. Escribe más para afinar la búsqueda.</p>` : "");
}

function limpiarBusquedaPriceCheck() {
  document.getElementById("pc-buscar").value = "";
  renderCategoriasMenu();
}

function abrirSublineaPriceCheck(i) {
  const r = priceCheckRefs[i];
  if (!r) return;
  categoriaSeleccionada = r.cat;
  seleccionarSublinea(r.sub);
  if (r.producto) resaltarProductoEnSublinea(r.producto);
}

function resaltarProductoEnSublinea(nombre) {
  const fila = [...document.querySelectorAll("#lista-productos-body .item-producto-row")]
    .find(row => row.querySelector("[data-producto]").getAttribute("data-producto") === nombre);
  if (!fila) return null;
  setTimeout(() => fila.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  fila.classList.add("bg-blue-50", "ring-2", "ring-blue-400");
  setTimeout(() => fila.classList.remove("bg-blue-50", "ring-2", "ring-blue-400"), 2200);
  return fila;
}

// En el catálogo la descripción trae el "1X12" del bulto: se quita del título.
const tituloProducto = (p) => (p.codigo ? p.producto.replace(PATRON_BULTO, "").replace(/\s+/g, " ").trim() : p.producto);

function htmlImagenYNombre(prod, slug) {
  const isSura = prod.tipo === "SURA";
  return `
        <img id="img-prod-${slug}" src="" alt="" onclick="mostrarImagenAmpliada(this.src)" class="w-14 h-14 rounded-2xl object-contain bg-white p-1 shadow-sm hidden flex-shrink-0 cursor-zoom-in">
        <div id="img-prod-${slug}-placeholder" class="w-14 h-14 rounded-2xl bg-white shadow-sm flex items-center justify-center text-gray-300 flex-shrink-0"><i class="fa-solid fa-image"></i></div>
        <div class="min-w-0 flex-1">
          <p class="font-medium text-gray-900 text-sm leading-snug">${escHtml(nombreLegible(tituloProducto(prod)))}</p>
          <p class="text-xs text-gray-500 mt-1 flex items-center gap-1 flex-wrap">${isSura ? '<span class="text-[10px] font-bold text-blue-600 bg-blue-50 rounded px-1.5 py-0.5 mr-0.5">SURA</span>' : ""}<span>${escHtml(nombreLegible(prod.marca))}</span><span>·</span><span>${escHtml(nombreLegible(prod.size) || "-")}</span></p>
        </div>`;
}

const datosProducto = (prod) => `data-producto="${escHtml(prod.producto)}" data-marca="${escHtml(prod.marca)}" data-tipo="${escHtml(prod.tipo)}" data-size="${escHtml(prod.size || '')}"`;

function seleccionarSublinea(sub) {
  sublineaSeleccionada = sub;
  document.getElementById("titulo-sublinea-activa").textContent = nombreLegible(sublineaSeleccionada);
  document.getElementById("subtitulo-sublinea-activa").textContent = `${clienteActual.nombre} · precios en dólares`;
  document.getElementById("search-producto-input").value = "";
  const productos = productosParaToma(categoriaSeleccionada, sublineaSeleccionada);
  document.getElementById("btn-guardar-productos").textContent = `Guardar ${productos.length} producto${productos.length === 1 ? "" : "s"}`;
  const tbody = document.getElementById("lista-productos-body");
  tbody.innerHTML = "";
  productos.forEach(prod => {
    const existente = registrosPreciosDB.find(r => r.codCliente === clienteActual.cod && r.producto === prod.producto && r.fecha === clienteActual.fecha && !esRegistroInventario(r));
    const slug = slugProducto(prod.producto);
    const row = document.createElement("div");
    row.className = "item-producto-row px-1 py-3 rounded-2xl transition";
    row.setAttribute("data-search", `${prod.producto} ${prod.marca}`.toLowerCase());
    const valPrecio = existente && existente.precio > 0 ? existente.precio.toFixed(2) : "";
    row.innerHTML = `
      <div class="flex items-center gap-3">${htmlImagenYNombre(prod, slug)}
        <div class="relative w-28 flex-shrink-0">
          <span class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-gray-500 text-sm">$</span>
          <input type="text" inputmode="numeric" autocomplete="off" value="${valPrecio}" ${datosProducto(prod)} onkeydown="manejarTeclaPrecioATM(event)" onpaste="manejarPegadoPrecioATM(event)" class="input-precio-prod w-full bg-white rounded-2xl shadow-sm border border-transparent pl-7 pr-3.5 py-3 text-right font-medium text-gray-900 text-base focus:border-blue-500 outline-none transition">
        </div>
      </div>`;
    tbody.appendChild(row);
    cargarImagenProductoEnFila(slug);
  });
  goToScreen(4);
}

function filtrarTablaProductos() {
  const term = document.getElementById("search-producto-input").value.toLowerCase();
  document.querySelectorAll("#lista-productos-body .item-producto-row").forEach(row => {
    row.classList.toggle("hidden", !row.getAttribute("data-search").includes(term));
  });
}

/* ----------------------- Inputs de precio estilo cajero (ATM) -----------------------
   El valor se maneja siempre en centavos: cada dígito nuevo entra por la derecha
   y empuja todo lo demás hacia la izquierda (10.00 -> tecla "5" -> 100.05).
   Backspace hace lo inverso (divide entre 10). No se aceptan letras ni símbolos.
   --------------------------------------------------------------------------------- */
function obtenerCentavosDeInput(input) {
  const digitos = (input.value || "0.00").replace(/[^0-9]/g, "");
  return parseInt(digitos, 10) || 0;
}

const PRECIO_MAXIMO_CENTAVOS = 2000; // $20.00 — tope de negocio para precios en anaquel
const PRECIO_ALERTA_CENTAVOS = 800; // $8.00 — a partir de aquí se pide confirmación al guardar

function formatearCentavos(centavos) {
  return (Math.max(0, centavos) / 100).toFixed(2);
}

// Si al escribir un dígito el valor supera el tope de negocio, se reinicia a
// $0.00 en vez de quedar pegado en el máximo (evita precios "falsos" por
// error de tecleo, ej. seguir tecleando después de llegar a 20.00).
function limitarCentavos(centavos) {
  return centavos > PRECIO_MAXIMO_CENTAVOS ? 0 : centavos;
}

function manejarTeclaPrecioATM(event) {
  const input = event.target;
  const tecla = event.key;

  // Navegación y atajos del navegador: se dejan pasar sin tocar el valor.
  if (["Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Enter", "Escape"].includes(tecla)
    || event.ctrlKey || event.metaKey) {
    return;
  }

  event.preventDefault(); // el input nunca se edita "a mano": todo pasa por aquí

  if (tecla === "Backspace" || tecla === "Delete") {
    input.value = formatearCentavos(Math.floor(obtenerCentavosDeInput(input) / 10));
  } else if (/^[0-9]$/.test(tecla)) {
    input.value = formatearCentavos(limitarCentavos(obtenerCentavosDeInput(input) * 10 + Number(tecla)));
  }
  // cualquier otra tecla (letras, símbolos) queda ignorada por el preventDefault de arriba
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function manejarPegadoPrecioATM(event) {
  event.preventDefault();
  const texto = (event.clipboardData || window.clipboardData).getData("text");
  const soloDigitos = texto.replace(/[^0-9]/g, "");
  if (!soloDigitos) return;
  let centavos = obtenerCentavosDeInput(event.target);
  for (const digito of soloDigitos) centavos = limitarCentavos(centavos * 10 + Number(digito));
  event.target.value = formatearCentavos(centavos);
  event.target.dispatchEvent(new Event("input", { bubbles: true }));
}

function presenciaDeRegistro(r) {
  // Registros sin el campo (anteriores a esta función): si tenían precio, el producto estaba.
  return r.presencia || (r.precio > 0 ? "SI" : "NO");
}

function precioDeInput(input) {
  // Acepta tanto "5.50" como "5,50" (teclado numérico en locale es-VE usa coma)
  const leido = parseFloat((input.value || "").toString().replace(",", "."));
  return !isNaN(leido) && leido > 0 ? leido : 0;
}

/* ----------------------- Escáner de código de barras -----------------------
   Solo en el Chequeo de Anaquel. Usa el lector nativo del navegador
   (BarcodeDetector, Chrome en Android) y, si no existe (iPhone), carga la librería
   ZXing la primera vez que se abre el escáner. Al leer un código (CodBarraProducto
   del catálogo) abre la marca del producto en el chequeo y lo resalta. */
const URL_LECTOR_ZXING = "https://cdn.jsdelivr.net/npm/@zxing/browser@0.1.5/umd/zxing-browser.min.js";
let escanerActivo = false;
let escanerStream = null;
let escanerControlesZxing = null;
let escanerUltimoCodigo = { codigo: "", hora: 0 };

const claveBarras = (v) => (v ?? "").toString().replace(/\D/g, "").replace(/^0+/, ""); // UPC-A (12) = EAN-13 con 0 adelante

function buscarProductoPorCodigo(codigo, lista = MAESTRO_PRODUCTOS) {
  const c = claveBarras(codigo);
  if (!c) return null;
  for (const p of lista) {
    if (p.barrasUnidad && claveBarras(p.barrasUnidad) === c) return { p };
  }
  return null;
}

function estadoEscaner(texto, tipo = "info") {
  const el = document.getElementById("escaner-estado");
  el.textContent = texto;
  el.className = `text-sm text-center ${tipo === "error" ? "text-rose-600 font-medium" : "text-gray-600"}`;
}

function cargarScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = resolve;
    script.onerror = () => reject(new Error("no se pudo cargar el lector (revisa la conexión)"));
    document.head.appendChild(script);
  });
}

async function abrirEscaner() {
  document.getElementById("toast").classList.add("hidden");
  document.getElementById("modal-escaner").classList.remove("hidden");
  document.getElementById("escaner-manual").value = "";
  estadoEscaner("Apunta al código de barras del producto.");
  escanerActivo = true;
  escanerUltimoCodigo = { codigo: "", hora: 0 };
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("este navegador no permite usar la cámara");
    const nativo = "BarcodeDetector" in window && (await BarcodeDetector.getSupportedFormats()).includes("ean_13");
    if (nativo) await escanearConLectorNativo();
    else await escanearConZxing();
  } catch (err) {
    if (escanerActivo) estadoEscaner(`No se pudo abrir la cámara: ${err.message}. Escribe el código abajo.`, "error");
  }
}

async function escanearConLectorNativo() {
  const video = document.getElementById("escaner-video");
  escanerStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  if (!escanerActivo) { detenerCamara(); return; }
  video.srcObject = escanerStream;
  await video.play();
  const detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "itf"] });
  const leer = async () => {
    if (!escanerActivo) return;
    try {
      const codigos = await detector.detect(video);
      if (codigos.length) procesarCodigoEscaneado(codigos[0].rawValue);
    } catch (err) { /* cuadro sin imagen todavía: se sigue intentando */ }
    if (escanerActivo) setTimeout(leer, 150);
  };
  leer();
}

async function escanearConZxing() {
  if (!window.ZXingBrowser) {
    estadoEscaner("Preparando el lector...");
    await cargarScript(URL_LECTOR_ZXING);
    if (!escanerActivo) return;
    estadoEscaner("Apunta al código de barras del producto.");
  }
  const lector = new ZXingBrowser.BrowserMultiFormatReader();
  escanerControlesZxing = await lector.decodeFromConstraints(
    { video: { facingMode: "environment" }, audio: false },
    document.getElementById("escaner-video"),
    (resultado) => { if (resultado && escanerActivo) procesarCodigoEscaneado(resultado.getText()); }
  );
  if (!escanerActivo) detenerCamara();
}

function detenerCamara() {
  escanerActivo = false;
  if (escanerControlesZxing) { escanerControlesZxing.stop(); escanerControlesZxing = null; }
  if (escanerStream) { escanerStream.getTracks().forEach(t => t.stop()); escanerStream = null; }
  document.getElementById("escaner-video").srcObject = null;
}

function cerrarEscaner() {
  detenerCamara();
  document.getElementById("modal-escaner").classList.add("hidden");
}

function procesarCodigoEscaneado(codigoLeido) {
  const codigo = (codigoLeido || "").toString().trim();
  if (!codigo) return;
  // La cámara lee el mismo código muchas veces por segundo: se ignora la repetición.
  const ahora = Date.now();
  if (codigo === escanerUltimoCodigo.codigo && ahora - escanerUltimoCodigo.hora < 2500) return;
  escanerUltimoCodigo = { codigo, hora: ahora };
  if (navigator.vibrate) navigator.vibrate(60);
  AnaquelModule.irAProductoPorCodigo(codigo);
}

/* Aviso flotante abajo (estilo CIMA), se cierra solo. */
let toastTimer = null;
function mostrarToast(titulo, subtitulo = "") {
  const toast = document.getElementById("toast");
  document.getElementById("toast-titulo").textContent = titulo;
  document.getElementById("toast-subtitulo").textContent = subtitulo;
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 3500);
}

// "X de Y" sublíneas de precios pendientes, sin depender de la pantalla.
function pendientesDePrecios() {
  let total = 0, hechas = 0;
  gruposDePrecios().forEach(({ cat, subs }) => subs.forEach(sub => {
    if (!productosParaToma(cat, sub).length) return;
    total++;
    if (estadoSublineaParaCliente(cat, sub).clave === "HOY") hechas++;
  }));
  return `${total - hechas} de ${total}`;
}

async function terminarVisita() {
  const ok = await mostrarConfirmacion(`${clienteActual.nombre}\nPrecios: ${pendientesDePrecios()} sublíneas pendientes.`, { titulo: "¿Terminar la visita?", textoConfirmar: "Terminar visita", variante: "info" });
  if (ok) cambiarCliente();
}

async function guardarPreciosToma() {
  const filas = [...document.querySelectorAll(".input-precio-prod")].map(inp => ({ inp, val: precioDeInput(inp) }));
  if (!filas.length) return;

  // Primera pasada: solo valida y confirma, sin tocar registrosPreciosDB todavía
  // (así un "Cancelar" en la confirmación no deja cambios a medias).
  if (!filas.some(f => f.val > 0)) {
    const continuar = await mostrarConfirmacion("Ningún producto tiene precio: se guardarán todos como «No está» en el anaquel. ¿Deseas continuar?", { titulo: "Sin precios", textoConfirmar: "Sí, guardar" });
    if (!continuar) return;
  }
  if (filas.some(f => f.val > PRECIO_ALERTA_CENTAVOS / 100)) {
    const continuar = await mostrarConfirmacion("La tabla presenta valores mayores a 8.00$, ¿Estas Seguro que Deseas Guardar?", { titulo: "Precio elevado", textoConfirmar: "Sí, guardar" });
    if (!continuar) return;
  }

  const nuevosRegistros = [];
  filas.forEach(f => {
    const prodNombre = f.inp.getAttribute("data-producto");
    // Solo reemplaza el precio del mismo día (los registros viejos de inventario no se tocan).
    registrosPreciosDB = registrosPreciosDB.filter(r => !(r.codCliente === clienteActual.cod && r.producto === prodNombre && r.fecha === clienteActual.fecha && !esRegistroInventario(r)));
    const registro = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      fecha: clienteActual.fecha, codCliente: clienteActual.cod, nombreCliente: clienteActual.nombre,
      rutaAsesor: asesorInfo.codigo || "",
      canal: clienteActual.canal, region: clienteActual.region, estado: clienteActual.estado, ciudad: clienteActual.ciudad,
      categoria: categoriaSeleccionada, sublinea: sublineaSeleccionada,
      producto: prodNombre, marca: f.inp.getAttribute("data-marca"), size: f.inp.getAttribute("data-size") || "", tipo: f.inp.getAttribute("data-tipo"),
      toma: "PRECIO",
      precio: f.val, // 0 = sin precio
      presencia: f.val > 0 ? "SI" : "NO",
      cantidad: 0,
      synced: false, // se marca true cuando llega a la nube (ver sincronizarPendientes)
    };
    registrosPreciosDB.push(registro);
    nuevosRegistros.push(registro);
  });

  guardarLocal('registrosPrecios', JSON.stringify(registrosPreciosDB));
  poblarFiltrosVisualizador(); // refresca Región/Estado/Ciudad de Analytics con los datos recién capturados
  renderCategoriasMenu();
  goToScreen(2);
  mostrarToast(`«${nombreLegible(sublineaSeleccionada)}» queda en «Hoy»`, "Precios: las pendientes siguen en «Nunca».");

  // Intenta subir a la nube en segundo plano; si falla (sin señal) queda
  // pendiente y se reintenta solo (ver sincronizarPendientes / evento 'online').
  nuevosRegistros.forEach(r => subirRegistroANube(r));
}

/* ============ 4.5 CHEQUEO DE ANAQUEL (DataCheck) ============
   Módulo aparte de la toma de precios: por cliente y fecha, el asesor revisa
   los SKU SURA marca por marca (Hay / Poco / Agotado, motivo y unidades en
   anaquel), marca la ejecución visual por marca (exhibidor,
   precio visible) y puede adjuntar una foto general.
   - Local (offline-first): visitas en "datacheck_sura_anaquel_v1" indexadas por
     clienteCodigo_fecha y cola en "datacheck_sura_anaquel_queue_v1". La foto va
     a IndexedDB (no cabe en localStorage).
   - Nube: colección "chequeosAnaquel" (un documento por visita, mismo id) y la
     foto en chequeosAnaquel/{visita}/foto/principal. No toca "registrosPrecios". */
const STORAGE_ANAQUEL = "datacheck_sura_anaquel_v1";
const STORAGE_ANAQUEL_COLA = "datacheck_sura_anaquel_queue_v1";
const MOTIVOS_ANAQUEL = ["Sin pedido", "Falta reposición", "Exhibidor vacío"];
const ESTADOS_SKU = { HAY: "Hay", POCO: "Poco", AGOTADO: "Agotado" };
// Regla de "Poco": menos de este porcentaje de un bulto, en unidades completas
// (bulto de 12 → Poco con 1 a 3 unidades). Se marca sola pero el asesor puede cambiarla.
const PORCENTAJE_POCO_BULTO = 0.3;
const DIAS_CONSERVAR_SINCRONIZADAS = 45; // las visitas ya en la nube se borran del teléfono pasado este tiempo
const claveFotoAnaquel = (visitKey) => `datacheck_foto_${visitKey}`;

const AnaquelModule = {
  visitaActual: null,
  marcaActiva: null,     // sublínea abierta: marca + sublínea (null = lista de sublíneas)
  sublineaActiva: null,
  gruposEnPantalla: [],  // índice -> { marca, sublinea }, para los onclick
  skusEnPantalla: [],    // índice -> sku, para los onclick

  /* ---------- Datos base ---------- */
  // SKU del chequeo: el Catálogo SURA (query de artículos); si este teléfono no lo
  // tiene, los productos SURA activos de la maestra.
  skus() {
    if (MAESTRO_CATALOGO_SURA.length) return MAESTRO_CATALOGO_SURA;
    return MAESTRO_PRODUCTOS.filter(p => p.tipo === "SURA" && !productoInactivo(p));
  },
  claveSku(p) { return p.codigo || (p.id ? `ID${p.id}` : slugProducto(p.producto)); },
  marcaDe(p) { return (p.marca || "SIN MARCA").toString().trim().toUpperCase(); },
  marcas() { return [...new Set(this.skus().map(p => this.marcaDe(p)))].sort((a, b) => a.localeCompare(b, "es")); },

  getAll() {
    try { return JSON.parse(localStorage.getItem(STORAGE_ANAQUEL) || "{}"); } catch (e) { return {}; }
  },
  saveAll(data) {
    try { guardarLocal(STORAGE_ANAQUEL, JSON.stringify(data)); return true; }
    catch (e) { mostrarAlerta("No se pudo guardar el chequeo en este teléfono: el almacenamiento está lleno.", "error"); return false; }
  },
  getCola() {
    try { return JSON.parse(localStorage.getItem(STORAGE_ANAQUEL_COLA) || "[]"); } catch (e) { return []; }
  },
  saveCola(cola) {
    guardarLocal(STORAGE_ANAQUEL_COLA, JSON.stringify([...new Set(cola)]));
    this.pintarBarraSync();
  },

  // Al iniciar: borra del teléfono las visitas ya sincronizadas y viejas (siguen en la nube).
  limpiarAntiguas() {
    const limite = new Date(Date.now() - DIAS_CONSERVAR_SINCRONIZADAS * 86400000).toISOString().slice(0, 10);
    const all = this.getAll();
    let cambio = false;
    Object.entries(all).forEach(([k, v]) => {
      if (v.syncStatus === "SINCRONIZADO" && v.fecha < limite) { delete all[k]; idbDel(claveFotoAnaquel(k)); cambio = true; }
    });
    if (cambio) this.saveAll(all);
  },

  resumen(v) {
    const items = Object.values((v && v.items) || {}).filter(x => x.status);
    return {
      skus: items.length,
      agotados: items.filter(x => x.status === "AGOTADO").length,
      unidades: items.reduce((n, x) => n + (Number(x.unidades) || 0), 0),
    };
  },

  abrirParaClienteActual() {
    const key = `${clienteActual.cod}_${clienteActual.fecha}`;
    this.visitaActual = this.getAll()[key] || {
      visitKey: key,
      clienteCodigo: clienteActual.cod, clienteNombre: clienteActual.nombre,
      canal: clienteActual.canal, region: clienteActual.region, estadoGeo: clienteActual.estado, ciudad: clienteActual.ciudad,
      fecha: clienteActual.fecha,
      asesorCodigo: asesorInfo.codigo || "",
      estado: "BORRADOR", syncStatus: "LOCAL",
      tieneFoto: false,
      marcas: {}, items: {},
    };
    this.marcaActiva = null;
    this.sublineaActiva = null;
    document.getElementById("an-buscar").value = "";
    document.getElementById("an-cliente-nombre").textContent = clienteActual.nombre;
    document.getElementById("an-cliente-meta").textContent = `${clienteActual.cod} · ${clienteActual.ciudad || clienteActual.region} · ${clienteActual.fecha}`;
    document.getElementById("an-aviso-catalogo").classList.toggle("hidden", MAESTRO_CATALOGO_SURA.length > 0);
    this.render();
    this.pintarFoto();
    goToScreen(7);
  },

  /* ---------- Pantalla: sublíneas agrupadas por marca › SKU ---------- */
  render() {
    this.renderNavegacion();
    this.renderCierre();
    this.pintarBarraSync();
  },

  hayBusqueda() { return !!document.getElementById("an-buscar").value.trim(); },
  onBuscar() { this.renderNavegacion(); },

  // Unidades desde las que ya es "Hay" (0 = el producto no tiene bulto conocido: sin regla).
  umbralPoco(p) {
    const bulto = Number(p.unidadesPorBulto) || 0;
    return bulto > 1 ? Math.ceil(bulto * PORCENTAJE_POCO_BULTO) : 0;
  },

  lineaDe(p) { return (p.sublinea || "SIN LÍNEA").toString().trim(); },
  progreso(lista) {
    const items = this.visitaActual.items;
    return { hechos: lista.filter(p => (items[this.claveSku(p)] || {}).status).length, total: lista.length };
  },
  estadoGrupo({ hechos, total }) {
    if (!hechos) return { texto: "Sin empezar", clase: "text-amber-500", completo: false };
    if (hechos >= total) return { texto: "Completa", clase: "text-emerald-600", completo: true };
    return { texto: `${hechos} de ${total}`, clase: "text-blue-600", completo: false };
  },
  // SKU del nivel abierto (sin búsqueda): marca y/o sublínea elegidas.
  skusDelNivel() {
    return this.skus().filter(p => this.marcaDe(p) === this.marcaActiva && this.lineaDe(p) === this.sublineaActiva);
  },

  // Posición de una sublínea según el orden interno de Administración (el de Price check);
  // las que no están en ese orden van al final, alfabéticas.
  ordenSublineas(lineas) {
    const orden = [];
    obtenerCategoriasOrdenadas().forEach(cat => obtenerSublineasOrdenadas(cat).forEach(sub => orden.push(normTxt(sub))));
    const pos = (l) => { const i = orden.indexOf(normTxt(l)); return i < 0 ? Infinity : i; };
    return [...lineas].sort((a, b) => pos(a) - pos(b) || a.localeCompare(b, "es"));
  },
  enHoja() { return this.hayBusqueda() || !!this.sublineaActiva; },

  abrirGrupo(i) {
    const g = this.gruposEnPantalla[i];
    this.marcaActiva = g.marca;
    this.sublineaActiva = g.sublinea;
    this.renderNavegacion();
    document.getElementById("an-migas").scrollIntoView({ behavior: "smooth", block: "start" });
  },

  // La X del buscador: quita solo la búsqueda y deja al asesor en el nivel donde estaba.
  limpiarBusqueda() {
    document.getElementById("an-buscar").value = "";
    this.renderNavegacion();
  },

  // Quita búsqueda y marca/sublínea elegidas: vuelve a la lista completa.
  quitarFiltros() {
    document.getElementById("an-buscar").value = "";
    this.marcaActiva = null;
    this.sublineaActiva = null;
    this.renderNavegacion();
  },

  subirNivel() { this.quitarFiltros(); },

  renderNavegacion() {
    const busca = this.hayBusqueda();
    document.getElementById("an-buscar-limpiar").classList.toggle("hidden", !busca);

    this.renderMigas();
    this.renderFlagsMarca();

    const hoja = this.enHoja();
    document.getElementById("an-lista-grupos").classList.toggle("hidden", hoja);
    document.getElementById("an-lista-skus").classList.toggle("hidden", !hoja);
    if (hoja) this.renderSkus();
    else this.renderGrupos();
  },

  // Encabezado del nivel abierto, con flecha para subir un nivel y su avance.
  renderMigas() {
    const caja = document.getElementById("an-migas");
    const abierto = !this.hayBusqueda() && !!this.sublineaActiva;
    caja.classList.toggle("hidden", !abierto);
    if (!abierto) return;
    const est = this.estadoGrupo(this.progreso(this.skusDelNivel()));
    const titulo = nombreLegible(this.sublineaActiva);
    const arriba = this.marcaActiva;
    caja.innerHTML = `
      <button type="button" onclick="AnaquelModule.subirNivel()" class="w-10 h-10 rounded-full bg-gray-50 hover:bg-gray-100 flex items-center justify-center text-gray-900 transition flex-shrink-0" title="Volver"><i class="fa-solid fa-arrow-left"></i></button>
      <div class="min-w-0 flex-1">
        <p class="text-[11px] text-gray-500 truncate">${escHtml(arriba)}</p>
        <h3 class="font-medium text-gray-900 leading-tight truncate">${escHtml(titulo)}</h3>
      </div>
      <span class="flex flex-col items-end gap-1 flex-shrink-0">
        <span class="flex items-center gap-1.5 text-xs font-medium ${est.clase}">${est.completo ? '<i class="fa-solid fa-circle-check"></i>' : ""}${est.texto}</span>
        <button type="button" onclick="AnaquelModule.quitarFiltros()" class="text-[11px] font-medium text-gray-500 hover:text-blue-600 flex items-center gap-1"><i class="fa-solid fa-filter-circle-xmark"></i>Quitar filtro</button>
      </span>`;
  },

  // Filas al estilo de Price check (marcas o sublíneas), con su avance.
  htmlFilas(filas) {
    filas.sort((a, b) => a.est.completo - b.est.completo); // las completas bajan al final
    return `<div class="bg-white rounded-2xl shadow-sm divide-y divide-gray-100 overflow-hidden">` + filas.map(f => {
      const i = this.gruposEnPantalla.push(f.ref) - 1;
      return `<button type="button" onclick="AnaquelModule.abrirGrupo(${i})" class="w-full text-left flex items-center justify-between gap-3 px-4 py-3.5 transition ${f.est.completo ? "bg-emerald-50 ring-2 ring-inset ring-emerald-600 rounded-2xl" : "hover:bg-gray-50"}">
        <span class="min-w-0"><span class="block font-medium text-[15px] text-gray-900">${escHtml(f.nombre)}</span><span class="block text-xs text-gray-500 mt-0.5">${escHtml(f.detalle)}</span></span>
        <span class="flex items-center gap-2 flex-shrink-0 text-xs font-medium ${f.est.clase}">${f.est.completo ? '<i class="fa-solid fa-circle-check"></i>' : ""}${f.est.texto}<i class="fa-solid fa-chevron-right text-gray-300 text-[10px]"></i></span>
      </button>`;
    }).join("") + `</div>`;
  },

  // Lista principal: sublíneas, bajo el nombre de cada marca (ADI › sus sublíneas...).
  renderGrupos() {
    this.gruposEnPantalla = [];
    const cont = document.getElementById("an-lista-grupos");
    const plural = (n, t) => `${n} ${t}${n === 1 ? "" : "s"}`;
    const agrupar = (lista, fn) => lista.reduce((m, p) => { const k = fn(p); (m[k] = m[k] || []).push(p); return m; }, {});
    const porMarca = agrupar(this.skus(), p => this.marcaDe(p));
    const html = Object.keys(porMarca).sort((a, b) => a.localeCompare(b, "es")).map(marca => {
      const porLinea = agrupar(porMarca[marca], p => this.lineaDe(p));
      const pm = this.progreso(porMarca[marca]);
      const filas = this.ordenSublineas(Object.keys(porLinea)).map(l => ({
        nombre: nombreLegible(l), detalle: plural(porLinea[l].length, "producto"),
        est: this.estadoGrupo(this.progreso(porLinea[l])), ref: { marca, sublinea: l },
      }));
      return `<div class="space-y-1.5">
        <div class="flex items-center justify-between px-1"><p class="text-[11px] font-bold uppercase tracking-wider text-slate-700">${escHtml(marca)}</p><span class="text-[11px] text-gray-400">${pm.hechos}/${pm.total}</span></div>
        ${this.htmlFilas(filas)}</div>`;
    }).join("");
    cont.innerHTML = html || `<div class="bg-white rounded-2xl shadow-sm py-8 px-4 text-center text-xs text-gray-400">No hay productos SURA para revisar.</div>`;
  },

  // Exhibidor / Precio visible se marcan por marca: se ven al estar dentro de una marca.
  renderFlagsMarca() {
    const caja = document.getElementById("an-flags-marca");
    const ver = !this.hayBusqueda() && !!this.sublineaActiva;
    caja.classList.toggle("hidden", !ver);
    if (!ver) return;
    document.getElementById("an-marca-label").textContent = `· ${this.marcaActiva}`;
    const flags = this.visitaActual.marcas[this.marcaActiva] || {};
    const pintar = (id, activo) => {
      document.getElementById(id).className = `px-3 py-1.5 rounded-lg text-xs font-bold border transition flex items-center gap-1.5 ${activo ? "bg-emerald-50 text-emerald-700 border-emerald-300" : "bg-gray-50 text-gray-500 border-gray-200"}`;
    };
    pintar("an-toggle-exhibidor", !!flags.exhibidor);
    pintar("an-toggle-precio", !!flags.precioVisible);
  },

  toggleFlagMarca(flag) {
    const m = this.marcaActiva;
    if (!m) return;
    if (!this.visitaActual.marcas[m]) this.visitaActual.marcas[m] = { exhibidor: false, precioVisible: false };
    this.visitaActual.marcas[m][flag] = !this.visitaActual.marcas[m][flag];
    this.persistir();
    this.renderFlagsMarca();
  },

  skusAMostrar() {
    const q = document.getElementById("an-buscar").value.trim();
    if (!q) return this.skusDelNivel();
    const nq = normTxt(q), cb = claveBarras(q);
    return this.skus().filter(p => normTxt(p.producto).includes(nq) || normTxt(p.marca).includes(nq) || String(p.codigo || "") === q
      || (cb.length >= 6 && p.barrasUnidad && claveBarras(p.barrasUnidad) === cb)).slice(0, 60);
  },

  renderSkus() {
    const busca = this.hayBusqueda();
    // En la búsqueda se separa por marca y sublínea; dentro de una sublínea ya está todo junto.
    const grupoDe = (p) => busca ? `${this.marcaDe(p)} · ${nombreLegible(this.lineaDe(p))}` : "";
    const lista = this.skusAMostrar()
      .sort((a, b) => grupoDe(a).localeCompare(grupoDe(b), "es") || a.producto.localeCompare(b.producto, "es"));
    this.skusEnPantalla = lista;
    const cont = document.getElementById("an-lista-skus");
    if (!lista.length) {
      cont.innerHTML = `<div class="bg-white rounded-2xl shadow-sm py-8 px-4 text-center text-xs text-gray-400">${busca ? "No se encontró ese producto SURA." : "No hay productos en esta sublínea."}</div>`;
      return;
    }
    let html = "", grupoActual = null;
    lista.forEach((p, i) => {
      const g = grupoDe(p);
      if (g && g !== grupoActual) {
        html += `<p class="px-1 pt-2 text-[10px] font-medium uppercase tracking-wider text-gray-400">${escHtml(g)}</p>`;
        grupoActual = g;
      }
      html += this.htmlTarjeta(p, i);
    });
    cont.innerHTML = html;
  },

  item(p) { return this.visitaActual.items[this.claveSku(p)] || { status: "", unidades: 0, motivo: "" }; },

  htmlTarjeta(p, i) {
    const it = this.item(p);
    const estiloEstado = (st) => {
      const activo = it.status === st;
      if (st === "HAY") return activo ? "bg-emerald-600 text-white border-emerald-600 shadow-sm" : "bg-white text-slate-700 border-gray-200 hover:bg-emerald-50";
      if (st === "POCO") return activo ? "bg-amber-500 text-white border-amber-500 shadow-sm" : "bg-white text-slate-700 border-gray-200 hover:bg-amber-50";
      return activo ? "bg-rose-500 text-white border-rose-500 shadow-sm" : "bg-white text-slate-700 border-gray-200 hover:bg-rose-50";
    };
    const conMotivo = it.status === "POCO" || it.status === "AGOTADO";
    const agotado = it.status === "AGOTADO";
    const detalle = [nombreLegible(p.size), p.codigo ? `Cód. ${p.codigo}` : ""].filter(Boolean).join(" · ");
    const umbral = this.umbralPoco(p);
    const auto = it.statusAuto && it.status === "POCO";
    return `
      <div class="tarjeta-sku bg-white rounded-2xl shadow-sm p-4 space-y-3 transition" data-clave="${escHtml(this.claveSku(p))}">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div class="min-w-0">
            <span class="text-[10px] font-bold text-blue-600 uppercase">${escHtml(this.marcaDe(p))}${detalle ? ` · ${escHtml(detalle)}` : ""}</span>
            <h4 class="text-sm font-medium text-gray-900 leading-snug">${escHtml(nombreLegible(tituloProducto(p)))}</h4>
          </div>
          <div class="grid grid-cols-3 gap-1.5 sm:w-64 flex-shrink-0">
            ${Object.entries(ESTADOS_SKU).map(([st, txt]) => `<button type="button" onclick="AnaquelModule.setStatus(${i}, '${st}')" class="py-2 rounded-lg text-xs font-bold border transition ${estiloEstado(st)}">${txt}</button>`).join("")}
          </div>
        </div>
        ${auto ? `
        <p class="flex items-start gap-1.5 text-[11px] text-amber-700 bg-amber-50 rounded-lg px-2.5 py-1.5"><i class="fa-solid fa-wand-magic-sparkles mt-0.5"></i><span>Marcado «Poco» automáticamente: hay menos del 30% de un bulto (menos de ${umbral} de ${p.unidadesPorBulto} uds). Puedes cambiarlo.</span></p>` : ""}
        ${conMotivo ? `
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-[10px] font-bold text-gray-400 uppercase mr-1">Motivo:</span>
          ${MOTIVOS_ANAQUEL.map((mot, j) => `<button type="button" onclick="AnaquelModule.setMotivo(${i}, ${j})" class="px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${it.motivo === mot ? "bg-rose-50 text-rose-700 border-rose-300" : "bg-gray-50 text-gray-600 border-gray-200"}">${mot}</button>`).join("")}
        </div>` : ""}
        <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
          <div class="flex items-center gap-2">
            <span class="text-xs font-bold text-gray-600">Unidades en anaquel</span>
            <div class="flex items-center border border-gray-300 rounded-lg overflow-hidden bg-white ${agotado ? "opacity-40" : ""}">
              <button type="button" onclick="AnaquelModule.chgUnidades(${i}, -1)" ${agotado ? "disabled" : ""} class="px-3 py-1.5 text-sm font-black text-gray-700 hover:bg-gray-100">-</button>
              <input type="text" inputmode="numeric" value="${it.unidades || 0}" ${agotado ? "disabled" : ""} oninput="AnaquelModule.setUnidades(${i}, this)" onfocus="this.select()" class="input-unidades-anaquel w-12 text-center text-xs font-bold focus:outline-none bg-white">
              <button type="button" onclick="AnaquelModule.chgUnidades(${i}, 1)" ${agotado ? "disabled" : ""} class="px-3 py-1.5 text-sm font-black text-gray-700 hover:bg-gray-100">+</button>
            </div>
          </div>
          ${umbral ? `<span class="text-[11px] text-gray-400">Bulto ${p.unidadesPorBulto} uds · Poco: menos de ${umbral}</span>` : ""}
        </div>
      </div>`;
  },

  // Vuelve a dibujar una sola tarjeta (no toda la lista: no se pierde el scroll).
  repintarTarjeta(i) {
    const p = this.skusEnPantalla[i];
    const vieja = document.querySelector(`#an-lista-skus .tarjeta-sku[data-clave="${CSS.escape(this.claveSku(p))}"]`);
    if (!vieja) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = this.htmlTarjeta(p, i).trim();
    vieja.replaceWith(tmp.firstElementChild);
  },

  asegurarItem(p) {
    const k = this.claveSku(p);
    if (!this.visitaActual.items[k]) {
      this.visitaActual.items[k] = { producto: p.producto, marca: this.marcaDe(p), linea: p.sublinea || "", categoria: p.categoria || "", status: "", unidades: 0, motivo: "" };
    }
    return this.visitaActual.items[k];
  },

  limpiarItemSiVacio(p) {
    const k = this.claveSku(p), it = this.visitaActual.items[k];
    if (it && !it.status && !it.unidades) delete this.visitaActual.items[k];
  },

  setStatus(i, st) {
    const p = this.skusEnPantalla[i], it = this.asegurarItem(p);
    it.status = it.status === st ? "" : st; // tocar de nuevo el mismo estado lo desmarca
    delete it.statusAuto; // lo eligió el asesor: manda sobre la regla del bulto
    if (it.status === "AGOTADO") it.unidades = 0;
    if (it.status === "HAY" || !it.status) it.motivo = "";
    this.limpiarItemSiVacio(p);
    this.persistir();
    this.repintarTarjeta(i);
    this.renderMigas();
    this.renderCierre();
  },

  setMotivo(i, j) {
    const it = this.asegurarItem(this.skusEnPantalla[i]);
    it.motivo = it.motivo === MOTIVOS_ANAQUEL[j] ? "" : MOTIVOS_ANAQUEL[j];
    this.persistir();
    this.repintarTarjeta(i);
  },

  // Al contar unidades se propone el estado: "Poco" si hay menos del 30% de un bulto,
  // si no "Hay". Solo cambia estados vacíos, "Hay" o los que puso la propia regla:
  // "Poco" elegido a mano (p. ej. con su motivo) y "Agotado" se respetan.
  aplicarUnidades(i, valor) {
    const p = this.skusEnPantalla[i], it = this.asegurarItem(p);
    if (it.status === "AGOTADO") return it;
    const antes = it.status;
    it.unidades = Math.max(0, Math.min(9999, valor));
    if (!it.status || it.status === "HAY" || it.statusAuto) {
      const umbral = this.umbralPoco(p);
      if (!it.unidades) {
        if (it.statusAuto) { it.status = ""; it.motivo = ""; delete it.statusAuto; }
      } else if (umbral && it.unidades < umbral) {
        it.status = "POCO"; it.statusAuto = true;
      } else {
        it.status = "HAY"; it.motivo = ""; delete it.statusAuto;
      }
    }
    const cambiaEstado = it.status !== antes;
    this.limpiarItemSiVacio(p);
    this.persistir();
    if (cambiaEstado) this.renderMigas();
    this.renderCierre();
    return { it, cambiaEstado };
  },

  chgUnidades(i, delta) {
    const it = this.item(this.skusEnPantalla[i]);
    this.aplicarUnidades(i, (Number(it.unidades) || 0) + delta);
    this.repintarTarjeta(i);
  },

  setUnidades(i, input) {
    input.value = input.value.replace(/[^0-9]/g, "").slice(0, 4);
    const r = this.aplicarUnidades(i, parseInt(input.value, 10) || 0);
    if (r && r.cambiaEstado) { // repinta la tarjeta y devuelve el foco al campo para seguir escribiendo
      this.repintarTarjeta(i);
      const nuevo = document.querySelector(`#an-lista-skus .tarjeta-sku[data-clave="${CSS.escape(this.claveSku(this.skusEnPantalla[i]))}"] .input-unidades-anaquel`);
      if (nuevo) { nuevo.focus(); const n = nuevo.value.length; nuevo.setSelectionRange(n, n); }
    }
  },

  /* ---------- Foto (1 por visita, comprimida) ---------- */
  onFotoSeleccionada(event) {
    const archivo = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!archivo) return;
    const lector = new FileReader();
    lector.onload = (ev) => {
      const img = new Image();
      img.onload = async () => {
        const canvas = document.createElement("canvas");
        const escala = Math.min(1, 800 / Math.max(img.width, img.height));
        canvas.width = Math.round(img.width * escala);
        canvas.height = Math.round(img.height * escala);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.65);
        try {
          await idbSet(claveFotoAnaquel(this.visitaActual.visitKey), dataUrl);
        } catch (e) {
          mostrarAlerta("No se pudo guardar la foto en este teléfono.", "error");
          return;
        }
        this.visitaActual.tieneFoto = true;
        this.persistir();
        this.pintarFoto();
        mostrarToast("Foto del anaquel guardada", "Se comprimió y se enviará con el chequeo.");
      };
      img.src = ev.target.result;
    };
    lector.readAsDataURL(archivo);
  },

  async pintarFoto() {
    const caja = document.getElementById("an-foto-thumb");
    const v = this.visitaActual;
    const foto = v && v.tieneFoto ? await idbGet(claveFotoAnaquel(v.visitKey)) : null;
    caja.innerHTML = foto ? `<img src="${foto}" class="w-full h-full object-cover" alt="Foto del anaquel">` : `<i class="fa-solid fa-camera"></i>`;
    document.getElementById("an-foto-label").textContent = foto ? "Foto adjuntada y comprimida en la visita." : "1 foto general comprimida por visita.";
    document.getElementById("an-btn-ver-foto").classList.toggle("hidden", !foto);
  },

  async verFoto() {
    const foto = await idbGet(claveFotoAnaquel(this.visitaActual.visitKey));
    if (foto) mostrarImagenAmpliada(foto);
  },

  /* ---------- Guardado, cierre y cola ---------- */
  persistir() {
    const v = this.visitaActual;
    v.actualizadoEn = new Date().toISOString();
    // Un chequeo ya cerrado que se corrige vuelve a la cola para subir la corrección.
    if (v.estado === "COMPLETADO" && v.syncStatus !== "EN_COLA") {
      v.syncStatus = "EN_COLA";
      this.saveCola([...this.getCola(), v.visitKey]);
    }
    const all = this.getAll();
    all[v.visitKey] = v;
    this.saveAll(all);
  },

  renderCierre() {
    const v = this.visitaActual, r = this.resumen(v);
    document.getElementById("an-cierre-estado").textContent = v.estado === "COMPLETADO" ? "Chequeo completado" : "Borrador local";
    const badge = document.getElementById("an-cierre-badge");
    if (v.syncStatus === "EN_COLA") { badge.textContent = "En cola"; badge.className = "bg-amber-100 text-amber-800 font-bold px-2 py-0.5 rounded-full text-[11px]"; }
    else if (v.syncStatus === "SINCRONIZADO") { badge.textContent = "Sincronizado"; badge.className = "bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full text-[11px]"; }
    else badge.className = "hidden";
    document.getElementById("an-cierre-meta").textContent = `${r.skus} SKU${r.skus === 1 ? "" : "s"} · ${r.agotados} agotado${r.agotados === 1 ? "" : "s"} · ${r.unidades} unidades`;
  },

  guardarBorrador() {
    this.persistir();
    this.renderCierre();
    mostrarToast("Borrador guardado", "Queda en este teléfono hasta que cierres el chequeo.");
  },

  async cerrarVisita() {
    const r = this.resumen(this.visitaActual);
    if (!r.skus) { await mostrarAlerta("Marca al menos 1 SKU (Hay, Poco o Agotado) antes de cerrar el chequeo.", "advertencia"); return; }
    this.visitaActual.estado = "COMPLETADO";
    this.visitaActual.syncStatus = "EN_COLA";
    this.persistir();
    this.saveCola([...this.getCola(), this.visitaActual.visitKey]);
    this.renderCierre();
    mostrarToast("Chequeo completado", "Quedó en la cola y se sincroniza en cuanto haya señal.");
    this.sincronizarCola({ silencioso: true });
  },

  pintarBarraSync() {
    const n = this.getCola().length;
    const badge = document.getElementById("an-cola-badge");
    if (!badge) return;
    badge.textContent = `${n} en cola`;
    badge.className = `font-bold px-2 py-0.5 rounded-full ${n ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`;
    const online = navigator.onLine;
    document.getElementById("an-net-dot").className = `w-2.5 h-2.5 rounded-full ${online ? "bg-emerald-500" : "bg-amber-500"}`;
    document.getElementById("an-net-label").textContent = online ? "Con conexión · guarda también sin señal" : "Sin conexión · se guarda en el teléfono";
  },

  sincronizando: false,
  async sincronizarCola({ silencioso = false } = {}) {
    const cola = this.getCola();
    if (!cola.length) { if (!silencioso) mostrarToast("Nada pendiente", "No hay chequeos en cola."); return; }
    if (!dbNube) { if (!silencioso) mostrarAlerta("Firebase no está configurado: los chequeos quedan en este teléfono.", "advertencia"); return; }
    if (!navigator.onLine) { if (!silencioso) mostrarToast("Sin conexión", "Se sincroniza solo cuando vuelva la señal."); return; }
    if (this.sincronizando) return;
    this.sincronizando = true;
    const all = this.getAll();
    let ok = 0, fallos = 0;
    for (const key of cola) {
      const v = all[key];
      if (!v) { ok++; continue; } // ya no existe en el teléfono: se saca de la cola
      try {
        const { syncStatus, ...doc } = v;
        await dbNube.collection("chequeosAnaquel").doc(key).set({ ...doc, estadoVisita: v.estado, sincronizadoEn: new Date().toISOString() });
        if (v.tieneFoto) {
          const foto = await idbGet(claveFotoAnaquel(key));
          if (foto) await dbNube.collection("chequeosAnaquel").doc(key).collection("foto").doc("principal").set({ fotoDataUrl: foto, actualizadoEn: v.actualizadoEn || "" });
        }
        v.syncStatus = "SINCRONIZADO";
        ok++;
      } catch (err) {
        console.warn(`[DataCheck] No se pudo sincronizar el chequeo ${key}:`, err.message);
        fallos++;
      }
    }
    this.saveAll(all);
    this.saveCola(cola.filter(k => all[k] && all[k].syncStatus !== "SINCRONIZADO"));
    this.sincronizando = false;
    if (this.visitaActual && all[this.visitaActual.visitKey]) {
      this.visitaActual.syncStatus = all[this.visitaActual.visitKey].syncStatus;
      if (!document.getElementById("screen-7").classList.contains("hidden")) this.renderCierre();
    }
    if (!silencioso || fallos) {
      if (fallos) mostrarToast(`${ok} sincronizado${ok === 1 ? "" : "s"}, ${fallos} pendiente${fallos === 1 ? "" : "s"}`, "Se reintenta solo cuando haya señal.");
      else mostrarToast(`${ok} chequeo${ok === 1 ? "" : "s"} sincronizado${ok === 1 ? "" : "s"}`, "Ya están en la nube.");
    }
  },

  /* ---------- Escáner ---------- */
  irAProductoPorCodigo(codigo) {
    const enCatalogo = buscarProductoPorCodigo(codigo, this.skus());
    if (!enCatalogo) {
      const enMaestra = buscarProductoPorCodigo(codigo);
      if (enMaestra && enMaestra.p.tipo !== "SURA") estadoEscaner(`«${nombreLegible(enMaestra.p.producto)}» es de la competencia: no se revisa en el chequeo SURA.`, "error");
      else if (!MAESTRO_CATALOGO_SURA.length) estadoEscaner("El Catálogo SURA no está cargado en este dispositivo, por eso no se reconocen los códigos. Pide al administrador que suba el query de artículos.", "error");
      else estadoEscaner(`El código ${codigo} no está en el Catálogo SURA.`, "error");
      return;
    }
    const p = enCatalogo.p;
    cerrarEscaner();
    // Abre la sublínea del producto escaneado, dentro de su marca.
    this.marcaActiva = this.marcaDe(p);
    this.sublineaActiva = this.lineaDe(p);
    document.getElementById("an-buscar").value = "";
    this.renderNavegacion();
    const tarjeta = document.querySelector(`#an-lista-skus .tarjeta-sku[data-clave="${CSS.escape(this.claveSku(p))}"]`);
    if (tarjeta) {
      setTimeout(() => tarjeta.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
      tarjeta.classList.add("ring-2", "ring-blue-400");
      setTimeout(() => tarjeta.classList.remove("ring-2", "ring-blue-400"), 2200);
    }
    mostrarToast(`Escaneado: ${nombreLegible(tituloProducto(p))}`, "Marca Hay / Poco / Agotado y las unidades en anaquel.");
  },
};

/* ---------- Analytics: Anaquel & Ejecución ---------- */
let chequeosNube = []; // visitas de todos los asesores (Admin/BI, en vivo)
let unsubscribeChequeosEnVivo = null;
let chartAnaquelMarcas = null, chartAnaquelMotivos = null;

function suscribirseChequeosEnVivo() {
  if (!dbNube || unsubscribeChequeosEnVivo) return;
  unsubscribeChequeosEnVivo = dbNube.collection("chequeosAnaquel").onSnapshot(
    snap => { chequeosNube = snap.docs.map(d => d.data()); renderAnaliticaAnaquel(); },
    err => console.error("[DataCheck] Error en la suscripción a chequeos:", err)
  );
}
function desuscribirseChequeosEnVivo() {
  if (unsubscribeChequeosEnVivo) { unsubscribeChequeosEnVivo(); unsubscribeChequeosEnVivo = null; }
}

// Visitas para Analytics: las de la nube y, encima, las de este teléfono (pueden ser más nuevas).
function chequeosParaAnalytics() {
  const porClave = new Map(chequeosNube.map(v => [v.visitKey, v]));
  Object.values(AnaquelModule.getAll()).forEach(v => {
    const nube = porClave.get(v.visitKey);
    if (!nube || (v.actualizadoEn || "") > (nube.actualizadoEn || "")) porClave.set(v.visitKey, v);
  });
  return [...porClave.values()];
}

// rango (opcional): { ini, fin } en lugar de las fechas de los filtros (período anterior).
function chequeosFiltrados(rango) {
  const val = (id) => document.getElementById(id).value;
  const reg = val("filter-region"), est = val("filter-estado"), ciu = val("filter-ciudad"), can = val("filter-canal");
  const ini = rango ? rango.ini : val("filter-fecha-inicio"), fin = rango ? rango.fin : val("filter-fecha-fin");
  const cat = val("filter-categoria"), sub = val("filter-sublinea"), marca = val("filter-marca"), asesor = val("filter-asesor");
  const filtraItems = cat || sub || marca;
  return chequeosParaAnalytics().filter(v =>
    (!reg || v.region === reg) && (!est || v.estadoGeo === est) && (!ciu || v.ciudad === ciu) && (!can || v.canal === can)
    && (!ini || v.fecha >= ini) && (!fin || v.fecha <= fin) && (!asesor || v.asesorCodigo === asesor)
  ).map(v => filtraItems ? {
    ...v, items: Object.fromEntries(Object.entries(v.items || {}).filter(([, it]) =>
      (!cat || normTxt(it.categoria) === normTxt(cat)) && (!sub || normTxt(it.linea) === normTxt(sub)) && (!marca || normTxt(it.marca) === normTxt(marca)))),
  } : v);
}

function renderAnaliticaAnaquel() {
  if (document.getElementById("analytics-anaquel").classList.contains("hidden")) return;
  const visitas = chequeosFiltrados();
  let total = 0, disponibles = 0, agotados = 0, sumaUnidades = 0;
  const porMarca = {}, porMotivo = {};
  visitas.forEach(v => Object.values(v.items || {}).forEach(it => {
    if (!it.status) return;
    total++;
    if (it.status !== "AGOTADO") disponibles++; else agotados++;
    sumaUnidades += Number(it.unidades) || 0;
    const m = it.marca || "SIN MARCA";
    porMarca[m] = porMarca[m] || { HAY: 0, POCO: 0, AGOTADO: 0 };
    porMarca[m][it.status]++;
    if (it.motivo) porMotivo[it.motivo] = (porMotivo[it.motivo] || 0) + 1;
  }));
  document.getElementById("kpi-osa").textContent = total ? `${Math.round(disponibles / total * 100)}%` : "0%";
  pintarDeltasAnaquel(kpisAnaquel(visitas));
  document.getElementById("kpi-oos").textContent = agotados;
  document.getElementById("kpi-prom-unidades").textContent = total ? (sumaUnidades / total).toFixed(1) : "0.0";
  document.getElementById("kpi-visitas").textContent = visitas.filter(v => Object.values(v.items || {}).some(it => it.status)).length;

  renderTablaDisponibilidadSublinea(visitas);
  renderTablaClientesQuiebres(visitas);
  renderTablaQuiebresRepetidos(visitas);
  renderEjecucionVisual(visitas);
  renderCoberturaChequeo(visitas);
  renderFotosChequeo(visitas);

  if (typeof Chart === "undefined") return;
  const marcas = Object.keys(porMarca).sort((a, b) => a.localeCompare(b, "es"));
  if (chartAnaquelMarcas) chartAnaquelMarcas.destroy();
  chartAnaquelMarcas = new Chart(document.getElementById("chart-anaquel-marcas"), {
    type: "bar",
    data: {
      labels: marcas.length ? marcas : ["Sin datos"],
      datasets: [
        { label: "Hay", data: marcas.map(m => porMarca[m].HAY), backgroundColor: "#17994e", borderRadius: 6 },
        { label: "Poco", data: marcas.map(m => porMarca[m].POCO), backgroundColor: "#e0a93a", borderRadius: 6 },
        { label: "Agotado", data: marcas.map(m => porMarca[m].AGOTADO), backgroundColor: "#f43f5e", borderRadius: 6 },
      ],
    },
    options: { responsive: true, maintainAspectRatio: false, scales: { x: { stacked: true }, y: { stacked: true, ticks: { precision: 0 } } } },
  });
  const motivos = MOTIVOS_ANAQUEL.filter(m => porMotivo[m]);
  if (chartAnaquelMotivos) chartAnaquelMotivos.destroy();
  chartAnaquelMotivos = new Chart(document.getElementById("chart-anaquel-motivos"), {
    type: "doughnut",
    data: {
      labels: motivos.length ? motivos : ["Sin datos"],
      datasets: [{ data: motivos.length ? motivos.map(m => porMotivo[m]) : [1], backgroundColor: motivos.length ? ["#f43f5e", "#e0a93a", "#2b59e0"] : ["#e3e1ea"] }],
    },
    options: { responsive: true, maintainAspectRatio: false },
  });
}

/* ---------- Analytics del chequeo: tablas de detalle ---------- */
const TD_ANAQUEL = "px-3 py-2 align-top";
const pctDisponible = (c) => c.total ? Math.round((c.HAY + c.POCO) / c.total * 100) : 0;
// Verde ≥ 90%, ámbar 70–89%, rojo < 70%.
const chipDisponible = (pct) => `<span class="inline-block min-w-[3.25rem] text-center px-2 py-0.5 rounded-full text-[11px] font-black ${pct >= 90 ? "bg-emerald-100 text-emerald-800" : pct >= 70 ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-700"}">${pct}%</span>`;
const motivoPrincipal = (conteo) => { const e = Object.entries(conteo).sort((a, b) => b[1] - a[1])[0]; return e ? `${e[0]} (${e[1]})` : "—"; };
const sinDatosAnaquel = (cols) => `<tr><td colspan="${cols}" class="px-3 py-6 text-center text-xs text-gray-400">Sin chequeos para estos filtros.</td></tr>`;

// 1) Disponibilidad por marca › sublínea: lo peor arriba.
function renderTablaDisponibilidadSublinea(visitas) {
  const g = {};
  visitas.forEach(v => Object.values(v.items || {}).forEach(it => {
    if (!it.status) return;
    const k = `${it.marca || "SIN MARCA"}|${it.linea || "SIN LÍNEA"}`;
    g[k] = g[k] || { marca: it.marca || "SIN MARCA", linea: it.linea || "SIN LÍNEA", HAY: 0, POCO: 0, AGOTADO: 0, total: 0 };
    g[k][it.status]++; g[k].total++;
  }));
  const filas = Object.values(g).map(c => ({ ...c, pct: pctDisponible(c) }))
    .sort((a, b) => a.pct - b.pct || b.AGOTADO - a.AGOTADO || a.marca.localeCompare(b.marca, "es"));
  document.getElementById("tabla-anaquel-sublineas").innerHTML = filas.length ? filas.map(c => `
    <tr class="hover:bg-gray-50">
      <td class="${TD_ANAQUEL}"><span class="block text-[10px] font-bold text-blue-600">${escHtml(c.marca)}</span><span class="font-medium text-gray-900">${escHtml(nombreLegible(c.linea))}</span></td>
      <td class="${TD_ANAQUEL} text-right">${c.total}</td>
      <td class="${TD_ANAQUEL} text-right text-emerald-700">${c.HAY}</td>
      <td class="${TD_ANAQUEL} text-right text-amber-700">${c.POCO}</td>
      <td class="${TD_ANAQUEL} text-right text-rose-600 font-bold">${c.AGOTADO}</td>
      <td class="${TD_ANAQUEL} text-right">${chipDisponible(c.pct)}</td>
    </tr>`).join("") : sinDatosAnaquel(6);
}

// 2) Clientes con más quiebres (Agotado, luego Poco).
function renderTablaClientesQuiebres(visitas) {
  const g = {};
  visitas.forEach(v => {
    const c = g[v.clienteCodigo] = g[v.clienteCodigo] || { cod: v.clienteCodigo, nombre: v.clienteNombre, ciudad: v.ciudad, visitas: 0, total: 0, AGOTADO: 0, POCO: 0, motivos: {} };
    let revisoAlgo = false;
    Object.values(v.items || {}).forEach(it => {
      if (!it.status) return;
      revisoAlgo = true; c.total++;
      if (it.status !== "HAY") c[it.status]++;
      if (it.motivo) c.motivos[it.motivo] = (c.motivos[it.motivo] || 0) + 1;
    });
    if (revisoAlgo) c.visitas++;
  });
  const filas = Object.values(g).filter(c => c.AGOTADO + c.POCO > 0)
    .sort((a, b) => b.AGOTADO - a.AGOTADO || b.POCO - a.POCO).slice(0, 10);
  document.getElementById("tabla-anaquel-clientes").innerHTML = filas.length ? filas.map((c, i) => `
    <tr class="hover:bg-gray-50">
      <td class="${TD_ANAQUEL} text-gray-400 font-bold">${i + 1}</td>
      <td class="${TD_ANAQUEL}"><span class="font-medium text-gray-900">${escHtml(c.nombre || c.cod)}</span><span class="block text-[10px] text-gray-500">${escHtml(c.cod)}${c.ciudad ? ` · ${escHtml(c.ciudad)}` : ""}</span></td>
      <td class="${TD_ANAQUEL} text-right">${c.visitas}</td>
      <td class="${TD_ANAQUEL} text-right text-rose-600 font-bold">${c.AGOTADO}</td>
      <td class="${TD_ANAQUEL} text-right text-amber-700">${c.POCO}</td>
      <td class="${TD_ANAQUEL} text-right">${chipDisponible(pctDisponible({ HAY: c.total - c.AGOTADO - c.POCO, POCO: c.POCO, total: c.total }))}</td>
      <td class="${TD_ANAQUEL} text-gray-600">${escHtml(motivoPrincipal(c.motivos))}</td>
    </tr>`).join("") : sinDatosAnaquel(7);
}

// 3) Quiebres repetidos: el mismo SKU Agotado en el mismo cliente en 2 o más
//    revisiones seguidas (se cuentan las visitas en que ese SKU se revisó).
function calcularQuiebresRepetidos(visitas) {
  const historial = {}; // cliente|sku -> [{ fecha, status, motivo }]
  visitas.forEach(v => Object.entries(v.items || {}).forEach(([sku, it]) => {
    if (!it.status) return;
    const k = `${v.clienteCodigo}|${sku}`;
    (historial[k] = historial[k] || { v, sku, it, revisiones: [] }).revisiones.push({ fecha: v.fecha, status: it.status, motivo: it.motivo || "", it, v });
  }));
  const casos = [];
  Object.values(historial).forEach(h => {
    const r = h.revisiones.sort((a, b) => a.fecha.localeCompare(b.fecha));
    let mejor = null, inicio = -1;
    r.forEach((x, i) => {
      if (x.status === "AGOTADO") { if (inicio < 0) inicio = i; }
      else inicio = -1;
      const largo = inicio < 0 ? 0 : i - inicio + 1;
      if (largo >= 2 && (!mejor || largo >= mejor.veces)) mejor = { veces: largo, desde: r[inicio].fecha, hasta: x.fecha, motivo: x.motivo };
    });
    if (!mejor) return;
    const ultima = r[r.length - 1];
    casos.push({
      ...mejor, cliente: ultima.v.clienteNombre || ultima.v.clienteCodigo, cod: ultima.v.clienteCodigo,
      producto: ultima.it.producto, marca: ultima.it.marca, sku: h.sku,
      sigue: ultima.status === "AGOTADO" && mejor.hasta === ultima.fecha, ultimaFecha: ultima.fecha,
    });
  });
  return casos.sort((a, b) => b.sigue - a.sigue || b.veces - a.veces || b.hasta.localeCompare(a.hasta));
}

function renderTablaQuiebresRepetidos(visitas) {
  const casos = calcularQuiebresRepetidos(visitas);
  document.getElementById("anaquel-repetidos-total").textContent = casos.length
    ? (n => `${n} ${n === 1 ? "sigue agotado" : "siguen agotados"} · ${casos.length} en total`)(casos.filter(c => c.sigue).length) : "";
  document.getElementById("tabla-anaquel-repetidos").innerHTML = casos.length ? casos.slice(0, 50).map(c => `
    <tr class="hover:bg-gray-50">
      <td class="${TD_ANAQUEL}"><span class="font-medium text-gray-900">${escHtml(c.cliente)}</span><span class="block text-[10px] text-gray-500">${escHtml(c.cod)}</span></td>
      <td class="${TD_ANAQUEL}"><span class="block text-[10px] font-bold text-blue-600">${escHtml(c.marca || "")} · Cód. ${escHtml(c.sku)}</span><span class="text-gray-900">${escHtml(nombreLegible(c.producto || ""))}</span></td>
      <td class="${TD_ANAQUEL} text-right font-black text-rose-600">${c.veces}</td>
      <td class="${TD_ANAQUEL} whitespace-nowrap text-gray-600">${c.desde} → ${c.hasta}</td>
      <td class="${TD_ANAQUEL} text-gray-600">${escHtml(c.motivo || "—")}</td>
      <td class="${TD_ANAQUEL}">${c.sigue
        ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700">Sigue agotado</span>'
        : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">Repuesto ${escHtml(c.ultimaFecha)}</span>`}</td>
    </tr>`).join("") : `<tr><td colspan="6" class="px-3 py-6 text-center text-xs text-gray-400">No hay productos agotados en dos o más visitas seguidas al mismo cliente.</td></tr>`;
}

// 4) Ejecución visual: % de visitas con exhibidor / precio visible, por marca
//    (sobre las visitas en que se revisó al menos un SKU de esa marca).
let chartAnaquelEjecucion = null;
function renderEjecucionVisual(visitas) {
  const g = {};
  visitas.forEach(v => {
    const marcasVisita = new Set(Object.values(v.items || {}).filter(it => it.status).map(it => it.marca || "SIN MARCA"));
    marcasVisita.forEach(m => {
      const f = (v.marcas || {})[m] || {};
      g[m] = g[m] || { visitas: 0, exhibidor: 0, precio: 0 };
      g[m].visitas++;
      if (f.exhibidor) g[m].exhibidor++;
      if (f.precioVisible) g[m].precio++;
    });
  });
  const marcas = Object.keys(g).sort((a, b) => a.localeCompare(b, "es"));
  const pct = (n, d) => d ? Math.round(n / d * 100) : 0;
  document.getElementById("tabla-anaquel-ejecucion").innerHTML = marcas.length ? marcas.map(m => `
    <tr class="hover:bg-gray-50">
      <td class="${TD_ANAQUEL} font-bold text-slate-800">${escHtml(m)}</td>
      <td class="${TD_ANAQUEL} text-right">${g[m].visitas}</td>
      <td class="${TD_ANAQUEL} text-right">${chipDisponible(pct(g[m].exhibidor, g[m].visitas))}</td>
      <td class="${TD_ANAQUEL} text-right">${chipDisponible(pct(g[m].precio, g[m].visitas))}</td>
    </tr>`).join("") : sinDatosAnaquel(4);
  if (typeof Chart === "undefined") return;
  if (chartAnaquelEjecucion) chartAnaquelEjecucion.destroy();
  chartAnaquelEjecucion = new Chart(document.getElementById("chart-anaquel-ejecucion"), {
    type: "bar",
    data: {
      labels: marcas.length ? marcas : ["Sin datos"],
      datasets: [
        { label: "% Exhibidor presente", data: marcas.map(m => pct(g[m].exhibidor, g[m].visitas)), backgroundColor: "#2b59e0", borderRadius: 6 },
        { label: "% Precio visible", data: marcas.map(m => pct(g[m].precio, g[m].visitas)), backgroundColor: "#17994e", borderRadius: 6 },
      ],
    },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100, ticks: { callback: v => v + "%" } } } },
  });
}

function cambiarPestanaAnalytics(pestana) {
  const anaquel = pestana === "ANAQUEL";
  document.getElementById("analytics-precios").classList.toggle("hidden", anaquel);
  document.getElementById("analytics-anaquel").classList.toggle("hidden", !anaquel);
  [["tab-analytics-precios", !anaquel], ["tab-analytics-anaquel", anaquel]].forEach(([id, activo]) => {
    document.getElementById(id).className = `flex-1 sm:flex-none px-5 py-2.5 rounded-xl text-sm font-medium transition ${activo ? "bg-blue-600 text-white shadow" : "text-gray-700 hover:bg-gray-50"}`;
  });
  if (anaquel) renderAnaliticaAnaquel(); else actualizarVisualizadorAnalytics();
}

// Filas del Excel: una por SKU revisado en cada visita.
function filasExcelChequeos() {
  const filas = [];
  chequeosFiltrados().forEach(v => Object.entries(v.items || {}).forEach(([codigo, it]) => {
    if (!it.status) return;
    const flags = (v.marcas || {})[it.marca] || {};
    filas.push({
      "Fecha": v.fecha, "Cód. Cliente": v.clienteCodigo, "Cliente": v.clienteNombre, "Ruta Asesor": v.asesorCodigo || "",
      "Canal": v.canal, "Región": v.region, "Estado": v.estadoGeo, "Ciudad": v.ciudad,
      "Categoría": it.categoria || "", "Línea": it.linea || "", "Marca": it.marca, "Código SURA": codigo, "Producto": it.producto,
      "Disponibilidad": ESTADOS_SKU[it.status] || it.status, "Poco automático (30% bulto)": it.statusAuto ? "Sí" : "", "Motivo": it.motivo || "",
      "Unidades en anaquel": Number(it.unidades) || 0,
      "Exhibidor presente (marca)": flags.exhibidor ? "Sí" : "No", "Precio visible (marca)": flags.precioVisible ? "Sí" : "No",
      "Foto": v.tieneFoto ? "Sí" : "No", "Estado del chequeo": v.estado === "COMPLETADO" ? "Completado" : "Borrador",
    });
  }));
  return filas;
}

/* ============ 5. FILTROS Y VISUALIZADOR ANALYTICS ============
   FIX del bug de Estado/Ciudad: la maqueta original declaraba los <select>
   filter-estado / filter-ciudad pero nunca los poblaba ni los leía en
   obtenerDataFiltrada(). Aquí se agregan onFilterRegionChange/EstadoChange
   para encadenar Región -> Estado -> Ciudad, y ambos campos se incluyen en
   el filtro final.
   --------------------------------------------------------------------- */
// Ubicaciones de precios y de chequeos juntas, para que los filtros sirvan en ambas pestañas.
function ubicacionesAnalytics() {
  return [...registrosPreciosDB.map(r => ({ region: r.region, estado: r.estado, ciudad: r.ciudad })),
    ...chequeosParaAnalytics().map(v => ({ region: v.region, estado: v.estadoGeo, ciudad: v.ciudad }))];
}
// Productos de la maestra y del Catálogo SURA (cuya "Línea" hace de sublínea en el chequeo).
const productosParaFiltros = () => [...MAESTRO_PRODUCTOS, ...MAESTRO_CATALOGO_SURA];
const unicosOrdenados = (lista) => [...new Map(lista.filter(Boolean).map(x => [normTxt(x), x.toString().trim()])).values()].sort((a, b) => a.localeCompare(b, "es"));
const opcionesSelect = (lista, todos) => `<option value="">${todos}</option>` + lista.map(x => `<option value="${escHtml(x)}">${escHtml(x)}</option>`).join("");

function poblarFiltrosVisualizador() {
  document.getElementById("filter-region").innerHTML = opcionesSelect(unicosOrdenados(ubicacionesAnalytics().map(u => u.region)), "Todas");
  document.getElementById("filter-categoria").innerHTML = opcionesSelect(unicosOrdenados(productosParaFiltros().map(p => p.categoria)), "Todas");
  document.getElementById("filter-marca").innerHTML = opcionesSelect(unicosOrdenados([...productosParaFiltros().map(p => (p.marca || "").toUpperCase()), ...registrosPreciosDB.map(r => (r.marca || "").toUpperCase())]), "Todas");
  const rutas = unicosOrdenados([...MAESTRO_VENDEDORES.map(v => v.cod), ...registrosPreciosDB.map(r => r.rutaAsesor), ...chequeosParaAnalytics().map(v => v.asesorCodigo)]);
  const nombres = new Map(MAESTRO_VENDEDORES.map(v => [v.cod, v.nombre]));
  document.getElementById("filter-asesor").innerHTML = `<option value="">Todos</option>` + rutas.map(r => `<option value="${escHtml(r)}">${escHtml(r)}${nombres.get(r) ? ` · ${escHtml(nombres.get(r))}` : ""}</option>`).join("");

  document.getElementById("filter-canal").innerHTML = `<option value="">Todos</option><option value="Cuentas Clave">Cuentas Claves</option><option value="Clientes Especiales">Clientes Especiales</option><option value="Tradicional">Canal Tradicional</option>`;

  onFilterRegionChange();
  onFilterCategoriaChange();
}

function onFilterRegionChange() {
  const regVal = document.getElementById("filter-region").value;
  const base = regVal ? ubicacionesAnalytics().filter(r => r.region === regVal) : ubicacionesAnalytics();
  const estSelect = document.getElementById("filter-estado");
  const prevEstado = estSelect.value;
  estSelect.innerHTML = '<option value="">Todos</option>' +
    [...new Set(base.map(r => r.estado))].filter(Boolean).sort().map(e => `<option value="${e}">${e}</option>`).join('');
  if ([...estSelect.options].some(o => o.value === prevEstado)) estSelect.value = prevEstado;
  onFilterEstadoChange();
}

function onFilterEstadoChange() {
  const regVal = document.getElementById("filter-region").value;
  const estVal = document.getElementById("filter-estado").value;
  let base = ubicacionesAnalytics();
  if (regVal) base = base.filter(r => r.region === regVal);
  if (estVal) base = base.filter(r => r.estado === estVal);
  const ciuSelect = document.getElementById("filter-ciudad");
  const prevCiudad = ciuSelect.value;
  ciuSelect.innerHTML = '<option value="">Todas</option>' +
    [...new Set(base.map(r => r.ciudad))].filter(Boolean).sort().map(c => `<option value="${c}">${c}</option>`).join('');
  if ([...ciuSelect.options].some(o => o.value === prevCiudad)) ciuSelect.value = prevCiudad;
  aplicarFiltrosDashboard();
}

function onFilterCategoriaChange() {
  const catVal = document.getElementById("filter-categoria").value;
  const subSelect = document.getElementById("filter-sublinea");
  subSelect.innerHTML = '<option value="">Todas</option>';
  const prods = productosParaFiltros().filter(p => !catVal || normTxt(p.categoria) === normTxt(catVal));
  subSelect.innerHTML = opcionesSelect(unicosOrdenados(prods.map(p => p.sublinea)), "Todas");
  onFilterSublineaChange();
}

// El filtro de Size Unificado se acota a la Categoría/Sublínea elegidas
// (igual que Estado se acota a la Región elegida).
function onFilterSublineaChange() {
  const catVal = document.getElementById("filter-categoria").value;
  const subVal = document.getElementById("filter-sublinea").value;
  let productos = MAESTRO_PRODUCTOS;
  if (catVal) productos = productos.filter(p => normTxt(p.categoria) === normTxt(catVal));
  if (subVal) productos = productos.filter(p => normTxt(p.sublinea) === normTxt(subVal));

  const sizeSelect = document.getElementById("filter-size");
  const prevSize = sizeSelect.value;
  sizeSelect.innerHTML = '<option value="">Todos</option>' +
    [...new Set(productos.map(p => p.size))].filter(Boolean).sort().map(s => `<option value="${s}">${s}</option>`).join('');
  if ([...sizeSelect.options].some(o => o.value === prevSize)) sizeSelect.value = prevSize;

  aplicarFiltrosDashboard();
}

function limpiarFiltrosVisualizador() {
  ["region", "estado", "ciudad", "canal", "categoria", "sublinea", "size", "marca", "asesor", "fecha-inicio", "fecha-fin"].forEach(f => document.getElementById("filter-" + f).value = "");
  poblarFiltrosVisualizador();
}

// rango (opcional): { ini, fin } en lugar de las fechas de los filtros (período anterior).
function obtenerDataFiltrada(rango) {
  const reg = document.getElementById("filter-region").value;
  const est = document.getElementById("filter-estado").value;
  const ciu = document.getElementById("filter-ciudad").value;
  const can = document.getElementById("filter-canal").value;
  const cat = document.getElementById("filter-categoria").value;
  const sub = document.getElementById("filter-sublinea").value;
  const size = document.getElementById("filter-size").value;
  const fInicio = rango ? rango.ini : document.getElementById("filter-fecha-inicio").value;
  const fFin = rango ? rango.fin : document.getElementById("filter-fecha-fin").value;
  const marca = document.getElementById("filter-marca").value;
  const asesor = document.getElementById("filter-asesor").value;
  return registrosPreciosDB.filter(r => {
    if (marca && normTxt(r.marca) !== normTxt(marca)) return false;
    if (asesor && r.rutaAsesor !== asesor) return false;
    if (reg && r.region !== reg) return false;
    if (est && r.estado !== est) return false;
    if (ciu && r.ciudad !== ciu) return false;
    if (can && r.canal !== can) return false;
    if (cat && normTxt(r.categoria) !== normTxt(cat)) return false;
    if (sub && normTxt(r.sublinea) !== normTxt(sub)) return false;
    if (size && normTxt(r.size) !== normTxt(size)) return false;
    if (fInicio && r.fecha < fInicio) return false;
    if (fFin && r.fecha > fFin) return false;
    return true;
  });
}

function aplicarFiltrosDashboard() { actualizarVisualizadorAnalytics(); renderAnaliticaAnaquel(); }

function actualizarVisualizadorAnalytics() {
  // Los registros de solo inventario (sin precio) no entran en promedios, mínimos ni gráficos.
  const dataFiltrada = obtenerDataFiltrada().filter(r => r.precio > 0 && !esRegistroInventario(r));
  if (dataFiltrada.length === 0) {
    ["min", "max", "avg", "sura-avg", "comp-avg"].forEach(id => {
      const el = document.getElementById(`kpi-${id}-precio`) || document.getElementById(`kpi-${id}`);
      if (el) el.textContent = "$0.00";
    });
    document.getElementById("kpi-count-precios").textContent = "0";
    document.getElementById("kpi-diff-pct").textContent = "Diferencial: 0.0%";
  } else {
    const precios = dataFiltrada.map(r => r.precio);
    const minP = Math.min(...precios), maxP = Math.max(...precios);
    const avgP = precios.reduce((a, b) => a + b, 0) / precios.length;
    document.getElementById("kpi-min-precio").textContent = `$${minP.toFixed(2)}`;
    document.getElementById("kpi-max-precio").textContent = `$${maxP.toFixed(2)}`;
    document.getElementById("kpi-avg-precio").textContent = `$${avgP.toFixed(2)}`;
    document.getElementById("kpi-count-precios").textContent = dataFiltrada.length;

    const suraR = dataFiltrada.filter(r => r.tipo === "SURA");
    const compR = dataFiltrada.filter(r => r.tipo === "COMPETENCIA");
    const suraAvg = suraR.length > 0 ? (suraR.reduce((a, b) => a + b.precio, 0) / suraR.length) : 0;
    const compAvg = compR.length > 0 ? (compR.reduce((a, b) => a + b.precio, 0) / compR.length) : 0;
    document.getElementById("kpi-sura-avg").textContent = `$${suraAvg.toFixed(2)}`;
    document.getElementById("kpi-comp-avg").textContent = `$${compAvg.toFixed(2)}`;

    const kpiDiff = document.getElementById("kpi-diff-pct");
    if (compAvg > 0) {
      const diffPct = ((suraAvg - compAvg) / compAvg) * 100;
      const sign = diffPct > 0 ? "+" : "";
      kpiDiff.textContent = `Diff SURA: ${sign}${diffPct.toFixed(1)}%`;
      kpiDiff.className = `text-[11px] font-bold ${diffPct <= 0 ? 'text-emerald-600' : 'text-rose-600'}`;
    } else {
      kpiDiff.textContent = `Diff: N/A`;
    }
  }
  // Los gráficos dependen de Chart.js (CDN externo). Si el CDN fue bloqueado
  // (ad-blocker, firewall corporativo) esto no debe impedir guardar precios
  // ni actualizar los KPIs de arriba.
  if (typeof Chart === "undefined") {
    console.warn("Chart.js no está disponible: los gráficos no se pueden renderizar.");
  } else {
    renderGraficoTendencia(dataFiltrada);
    renderGraficoBarrasOrdenadas(dataFiltrada);
    renderGraficoSuraVsComp(dataFiltrada);
    renderGraficoSuraVsCompSize(dataFiltrada);
  }
  pintarDeltasPrecios(kpisPrecios(dataFiltrada));
  renderIndicePrecioSublinea(dataFiltrada);
  renderEvolucionProducto(dataFiltrada);
  renderPreciosRaros(dataFiltrada);
  renderMapaCalor(dataFiltrada); // tabla HTML, no depende de Chart.js
  renderTablaDispersionPrecios(dataFiltrada); // tabla HTML, no depende de Chart.js
  if (sesionTipo === 'ADMIN') renderTablaCoberturaAsesor(dataFiltrada); // solo Administrador
}

/* ============================== 6. GRÁFICOS ============================== */
const NOMBRES_MES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function renderGraficoTendencia(data) {
  const ctx = document.getElementById("chart-tendencia").getContext("2d");
  if (chartTendenciaInstancia) chartTendenciaInstancia.destroy();

  // Agrupa por mes (YYYY-MM) en vez de por fecha exacta, así la tendencia se
  // lee como un promedio mensual en lugar de un zigzag por cada día capturado.
  const mesesObj = {};
  data.forEach(r => {
    const claveMes = (r.fecha || "").slice(0, 7); // "2026-03-19" -> "2026-03"
    if (!claveMes) return;
    if (!mesesObj[claveMes]) mesesObj[claveMes] = { suraSum: 0, suraC: 0, compSum: 0, compC: 0 };
    if (r.tipo === 'SURA') { mesesObj[claveMes].suraSum += r.precio; mesesObj[claveMes].suraC++; }
    else { mesesObj[claveMes].compSum += r.precio; mesesObj[claveMes].compC++; }
  });
  const sortedMeses = Object.keys(mesesObj).sort();
  const etiquetasMeses = sortedMeses.map(m => {
    const [anio, mes] = m.split("-");
    return `${NOMBRES_MES[parseInt(mes, 10) - 1]} ${anio}`;
  });
  const suraTrend = sortedMeses.map(m => mesesObj[m].suraC > 0 ? (mesesObj[m].suraSum / mesesObj[m].suraC).toFixed(2) : null);
  const compTrend = sortedMeses.map(m => mesesObj[m].compC > 0 ? (mesesObj[m].compSum / mesesObj[m].compC).toFixed(2) : null);

  chartTendenciaInstancia = new Chart(ctx, {
    type: 'line',
    data: {
      labels: etiquetasMeses,
      datasets: [
        { label: 'Promedio SURA ($)', data: suraTrend, borderColor: 'rgb(43, 89, 224)', backgroundColor: 'rgba(43, 89, 224, 0.1)', tension: 0.3, fill: true },
        { label: 'Promedio Competencia ($)', data: compTrend, borderColor: 'rgb(158, 156, 166)', backgroundColor: 'rgba(158, 156, 166, 0.1)', tension: 0.3, fill: true },
      ],
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { tooltip: { mode: 'index', intersect: false } }, scales: { y: { beginAtZero: false, ticks: { callback: v => '$' + Number(v).toFixed(2) } } } },
  });
}

function renderGraficoBarrasOrdenadas(data) {
  const ctx = document.getElementById("chart-barras-ordenadas").getContext("2d");
  if (chartBarrasInstancia) chartBarrasInstancia.destroy();
  const prodMap = {};
  data.forEach(r => { if (!prodMap[r.producto]) prodMap[r.producto] = { sum: 0, count: 0 }; prodMap[r.producto].sum += r.precio; prodMap[r.producto].count += 1; });
  let items = Object.keys(prodMap).map(p => ({ producto: p, avg: prodMap[p].sum / prodMap[p].count }));
  items.sort((a, b) => b.avg - a.avg);
  items = items.slice(0, 10);
  // El dataset guarda el nombre COMPLETO (nunca se trunca el dato real); solo
  // el texto pintado sobre el eje X se acorta con un tick callback, así el
  // tooltip siempre puede mostrar el nombre entero, grande y legible.
  chartBarrasInstancia = new Chart(ctx, {
    type: 'bar',
    data: { labels: items.map(i => i.producto), datasets: [{ label: 'Precio Promedio ($)', data: items.map(i => i.avg.toFixed(2)), backgroundColor: 'rgba(43, 89, 224, 0.85)', borderRadius: 4 }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          titleFont: { size: 15, weight: 'bold' },
          bodyFont: { size: 14 },
          padding: 12,
          callbacks: { title: (items) => items[0].label },
        },
      },
      scales: {
        y: { beginAtZero: true, ticks: { callback: v => '$' + Number(v).toFixed(2) } },
        x: {
          ticks: {
            font: { size: 9 }, maxRotation: 45, minRotation: 45,
            callback: function (value) {
              const label = this.getLabelForValue(value);
              return label.length > 20 ? label.substring(0, 20) + '...' : label;
            },
          },
        },
      },
    },
  });
}

function renderGraficoSuraVsComp(data) {
  const ctx = document.getElementById("chart-sura-vs-competencia").getContext("2d");
  if (chartSuraVsCompInstancia) chartSuraVsCompInstancia.destroy();
  const categorias = [...new Set(MAESTRO_PRODUCTOS.map(p => p.categoria))].filter(Boolean);
  const suraAvgs = [], compAvgs = [];
  categorias.forEach(cat => {
    const suraList = data.filter(r => normTxt(r.categoria) === normTxt(cat) && r.tipo === "SURA");
    const compList = data.filter(r => normTxt(r.categoria) === normTxt(cat) && r.tipo === "COMPETENCIA");
    suraAvgs.push(suraList.length ? (suraList.reduce((a, b) => a + b.precio, 0) / suraList.length).toFixed(2) : 0);
    compAvgs.push(compList.length ? (compList.reduce((a, b) => a + b.precio, 0) / compList.length).toFixed(2) : 0);
  });
  chartSuraVsCompInstancia = new Chart(ctx, {
    type: 'bar',
    data: { labels: categorias, datasets: [{ label: 'SURA ($)', data: suraAvgs, backgroundColor: 'rgba(43, 89, 224, 0.85)' }, { label: 'COMPETENCIA ($)', data: compAvgs, backgroundColor: 'rgba(158, 156, 166, 0.75)' }] },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { ticks: { callback: v => '$' + Number(v).toFixed(2) } } } },
  });
}

function renderGraficoSuraVsCompSize(data) {
  const ctx = document.getElementById("chart-sura-vs-competencia-size").getContext("2d");
  if (chartSuraVsCompSizeInstancia) chartSuraVsCompSizeInstancia.destroy();
  const sizes = [...new Set(data.map(r => r.size))].filter(Boolean)
    .sort((a, b) => numeroDeTexto(b) - numeroDeTexto(a));
  const suraAvgs = [], compAvgs = [];
  sizes.forEach(sz => {
    const suraList = data.filter(r => r.size === sz && r.tipo === "SURA");
    const compList = data.filter(r => r.size === sz && r.tipo === "COMPETENCIA");
    suraAvgs.push(suraList.length ? (suraList.reduce((a, b) => a + b.precio, 0) / suraList.length).toFixed(2) : 0);
    compAvgs.push(compList.length ? (compList.reduce((a, b) => a + b.precio, 0) / compList.length).toFixed(2) : 0);
  });
  chartSuraVsCompSizeInstancia = new Chart(ctx, {
    type: 'bar',
    data: { labels: sizes, datasets: [{ label: 'SURA ($)', data: suraAvgs, backgroundColor: 'rgba(43, 89, 224, 0.85)' }, { label: 'COMPETENCIA ($)', data: compAvgs, backgroundColor: 'rgba(158, 156, 166, 0.75)' }] },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { ticks: { callback: v => '$' + Number(v).toFixed(2) } } } },
  });
}

function renderMapaCalor(data) {
  const headerRow = document.getElementById("heatmap-header-row");
  const bodyRows = document.getElementById("heatmap-body-rows");
  const regiones = [...new Set(data.map(r => r.region))].filter(Boolean);
  const categorias = [...new Set(MAESTRO_PRODUCTOS.map(p => p.categoria))].filter(Boolean);
  headerRow.innerHTML = `<th class="py-2.5 px-3 text-left bg-gray-100 font-bold">Región</th>`;
  categorias.forEach(c => headerRow.innerHTML += `<th class="py-2.5 px-3 font-bold bg-gray-100">${c}</th>`);
  bodyRows.innerHTML = "";
  const maxG = Math.max(...data.map(r => r.precio), 1);
  regiones.forEach(reg => {
    let html = `<td class="py-3 px-3 font-bold text-gray-800 text-left bg-gray-50">${reg}</td>`;
    categorias.forEach(cat => {
      const sub = data.filter(r => r.region === reg && normTxt(r.categoria) === normTxt(cat));
      if (!sub.length) {
        html += `<td class="py-3 px-3 text-gray-300 italic">-</td>`;
      } else {
        const avg = sub.reduce((a, b) => a + b.precio, 0) / sub.length;
        const ratio = avg / maxG;
        const bg = ratio > 0.65 ? "bg-rose-100 text-rose-900 border-rose-200" : ratio > 0.35 ? "bg-amber-100 text-amber-900 border-amber-200" : "bg-emerald-100 text-emerald-900 border-emerald-200";
        html += `<td class="py-3 px-3 font-extrabold heatmap-cell rounded-md border ${bg}">$${avg.toFixed(2)}</td>`;
      }
    });
    const tr = document.createElement("tr");
    tr.innerHTML = html;
    bodyRows.appendChild(tr);
  });
}

// Tabla "Dispersión y Control de Precios": filas = Sublínea (expandible) ->
// Producto, valores = Mín/Máx/Promedio de precio. Filtrable por Tipo.
let pivotPreciosExpandido = new Set(); // sublíneas actualmente expandidas

function togglePivotPreciosSublinea(sublinea) {
  if (pivotPreciosExpandido.has(sublinea)) pivotPreciosExpandido.delete(sublinea);
  else pivotPreciosExpandido.add(sublinea);
  actualizarVisualizadorAnalytics();
}

// Agrega { min, max, sum, count } por sublínea y por producto en un solo paso.
function agregarPorSublineaYProducto(dataset) {
  const porSublinea = new Map(); // sublinea -> { agg, productos: Map(producto -> agg) }
  dataset.forEach(r => {
    const sub = r.sublinea || "(Sin sublínea)";
    if (!porSublinea.has(sub)) porSublinea.set(sub, { agg: { min: r.precio, max: r.precio, sum: 0, count: 0 }, productos: new Map() });
    const entrySub = porSublinea.get(sub);
    entrySub.agg.min = Math.min(entrySub.agg.min, r.precio);
    entrySub.agg.max = Math.max(entrySub.agg.max, r.precio);
    entrySub.agg.sum += r.precio; entrySub.agg.count += 1;

    if (!entrySub.productos.has(r.producto)) entrySub.productos.set(r.producto, { min: r.precio, max: r.precio, sum: 0, count: 0 });
    const entryProd = entrySub.productos.get(r.producto);
    entryProd.min = Math.min(entryProd.min, r.precio);
    entryProd.max = Math.max(entryProd.max, r.precio);
    entryProd.sum += r.precio; entryProd.count += 1;
  });
  return porSublinea;
}

function renderTablaDispersionPrecios(data) {
  const modo = document.getElementById("filter-pivot-tipo").value; // SURA | COMPETENCIA | AMBOS
  const header = document.getElementById("pivot-precios-header");
  const body = document.getElementById("pivot-precios-body");
  const celda = v => (v === undefined ? "-" : `$${v.toFixed(2)}`);
  const caret = sub => `<i class="fa-solid ${pivotPreciosExpandido.has(sub) ? "fa-caret-down" : "fa-caret-right"} text-gray-400 mr-1.5 w-3 inline-block"></i>`;

  if (modo === "AMBOS") {
    const suraPorSub = agregarPorSublineaYProducto(data.filter(r => r.tipo === "SURA"));
    const compPorSub = agregarPorSublineaYProducto(data.filter(r => r.tipo === "COMPETENCIA"));
    const sublineas = [...new Set([...suraPorSub.keys(), ...compPorSub.keys()])].sort();

    header.innerHTML = `
      <tr class="bg-slate-100 text-slate-600 text-[10px] font-black uppercase tracking-wider">
        <th rowspan="2" class="py-2 px-3 text-left border-b border-gray-200 align-bottom">Sublínea / Producto</th>
        <th colspan="3" class="py-1.5 px-3 text-center bg-blue-50 text-blue-700 border-b border-l border-gray-200">SURA</th>
        <th colspan="3" class="py-1.5 px-3 text-center bg-slate-200 text-slate-700 border-b border-l border-gray-200">Competencia</th>
      </tr>
      <tr class="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase">
        <th class="py-1.5 px-2 text-right border-l border-gray-200">Mín.</th><th class="py-1.5 px-2 text-right">Máx.</th><th class="py-1.5 px-2 text-right">Prom.</th>
        <th class="py-1.5 px-2 text-right border-l border-gray-200">Mín.</th><th class="py-1.5 px-2 text-right">Máx.</th><th class="py-1.5 px-2 text-right">Prom.</th>
      </tr>`;

    const filaAgg = (nombre, s, c, esPadre) => `<tr class="${esPadre ? "hover:bg-blue-50/50 transition cursor-pointer font-bold text-gray-800" : "bg-gray-50/70 text-gray-600"}"${esPadre ? ` onclick="togglePivotPreciosSublinea('${nombre.replace(/'/g, "\\'")}')"` : ""}>
        <td class="py-2 px-3 text-left ${esPadre ? "" : "pl-8"}">${esPadre ? caret(nombre) : ""}${nombre}</td>
        <td class="py-2 px-2 text-right border-l border-gray-100">${celda(s?.min)}</td>
        <td class="py-2 px-2 text-right">${celda(s?.max)}</td>
        <td class="py-2 px-2 text-right font-black text-blue-700">${celda(s ? s.sum / s.count : undefined)}</td>
        <td class="py-2 px-2 text-right border-l border-gray-100">${celda(c?.min)}</td>
        <td class="py-2 px-2 text-right">${celda(c?.max)}</td>
        <td class="py-2 px-2 text-right font-black text-slate-700">${celda(c ? c.sum / c.count : undefined)}</td>
      </tr>`;

    body.innerHTML = sublineas.length ? sublineas.map(sub => {
      const s = suraPorSub.get(sub), c = compPorSub.get(sub);
      let html = filaAgg(sub, s?.agg, c?.agg, true);
      if (pivotPreciosExpandido.has(sub)) {
        const productos = [...new Set([...(s?.productos.keys() || []), ...(c?.productos.keys() || [])])].sort();
        productos.forEach(p => { html += filaAgg(p, s?.productos.get(p), c?.productos.get(p), false); });
      }
      return html;
    }).join("") : `<tr><td colspan="7" class="py-6 text-center text-gray-400 italic">Sin registros para este tipo.</td></tr>`;
  } else {
    const porSub = agregarPorSublineaYProducto(data.filter(r => r.tipo === modo));
    const sublineas = [...porSub.keys()].sort();

    header.innerHTML = `<tr class="bg-slate-100 text-slate-600 text-[10px] font-black uppercase tracking-wider">
      <th class="py-2.5 px-3 text-left">Sublínea / Producto</th>
      <th class="py-2.5 px-3 text-right">Mín. de Precio ($)</th>
      <th class="py-2.5 px-3 text-right">Máx. de Precio ($)</th>
      <th class="py-2.5 px-3 text-right">Promedio de Precio ($)</th>
    </tr>`;

    const filaSimple = (nombre, e, esPadre) => `<tr class="${esPadre ? "hover:bg-blue-50/50 transition cursor-pointer font-bold text-gray-800" : "bg-gray-50/70 text-gray-600"}"${esPadre ? ` onclick="togglePivotPreciosSublinea('${nombre.replace(/'/g, "\\'")}')"` : ""}>
        <td class="py-2 px-3 text-left ${esPadre ? "" : "pl-8"}">${esPadre ? caret(nombre) : ""}${nombre}</td>
        <td class="py-2 px-3 text-right">${celda(e.min)}</td>
        <td class="py-2 px-3 text-right">${celda(e.max)}</td>
        <td class="py-2 px-3 text-right font-black text-blue-700">${celda(e.sum / e.count)}</td>
      </tr>`;

    body.innerHTML = sublineas.length ? sublineas.map(sub => {
      const entry = porSub.get(sub);
      let html = filaSimple(sub, entry.agg, true);
      if (pivotPreciosExpandido.has(sub)) {
        [...entry.productos.keys()].sort().forEach(p => { html += filaSimple(p, entry.productos.get(p), false); });
      }
      return html;
    }).join("") : `<tr><td colspan="4" class="py-6 text-center text-gray-400 italic">Sin registros para este tipo.</td></tr>`;
  }
}

// Tabla "Cobertura de Levantamiento por Asesor" (solo Administrador): filas =
// Ruta Asesor, columnas = Fecha, valores = clientes ÚNICOS visitados ese día.
// Filtro: Total Asesores / Asesores con Registro / Asesores sin Registro
// (cruza contra el MAESTRO_VENDEDORES completo para detectar quién no capturó nada).
function renderTablaCoberturaAsesor(data) {
  const modo = document.getElementById("filter-cobertura-modo").value; // TODOS | CON_REGISTRO | SIN_REGISTRO
  // Agrupa por mes (YYYY-MM) en vez de por fecha exacta, para leer la
  // cobertura como evolución mensual en lugar de una columna por cada día.
  const meses = [...new Set(data.map(r => (r.fecha || "").slice(0, 7)))].filter(Boolean).sort();
  const etiquetaMes = (m) => { const [anio, mes] = m.split("-"); return `${NOMBRES_MES[parseInt(mes, 10) - 1]} ${anio}`; };

  const porAsesor = new Map(); // ruta -> Map(mes -> cantidad de precios registrados)
  data.forEach(r => {
    const ruta = r.rutaAsesor || "(Sin asignar)";
    const mes = (r.fecha || "").slice(0, 7);
    if (!mes) return;
    if (!porAsesor.has(ruta)) porAsesor.set(ruta, new Map());
    const porMes = porAsesor.get(ruta);
    porMes.set(mes, (porMes.get(mes) || 0) + 1);
  });

  const todosLosAsesores = [...new Set(MAESTRO_VENDEDORES.map(v => v.cod))].filter(Boolean);
  const conRegistro = [...porAsesor.keys()];
  const sinRegistro = todosLosAsesores.filter(cod => !porAsesor.has(cod));

  const rutas = (modo === "CON_REGISTRO" ? conRegistro : modo === "SIN_REGISTRO" ? sinRegistro : [...new Set([...todosLosAsesores, ...conRegistro])]).sort();

  const header = document.getElementById("cobertura-header");
  header.innerHTML = `<th class="py-2.5 px-3 text-left">Ruta Asesor</th>` +
    meses.map(m => `<th class="py-2.5 px-3 text-center">${etiquetaMes(m)}</th>`).join("") +
    `<th class="py-2.5 px-3 text-center bg-slate-200 text-slate-800">Total</th>`;

  const body = document.getElementById("cobertura-body");
  body.innerHTML = rutas.length
    ? rutas.map(ruta => {
      const porMes = porAsesor.get(ruta);
      let totalAsesor = 0;
      let celdas = `<td class="py-2 px-3 font-bold text-gray-800 text-left">${ruta}</td>`;
      meses.forEach(m => {
        const cantidad = porMes && porMes.get(m);
        if (cantidad) totalAsesor += cantidad;
        celdas += `<td class="py-2 px-3 text-center">${cantidad || "-"}</td>`;
      });
      celdas += `<td class="py-2 px-3 text-center bg-slate-50 font-black">${totalAsesor}</td>`;
      return `<tr class="hover:bg-blue-50/50 transition${porMes ? "" : " text-gray-400 italic"}">${celdas}</tr>`;
    }).join("")
    : `<tr><td colspan="${meses.length + 2}" class="py-6 text-center text-gray-400 italic">Sin asesores para este filtro.</td></tr>`;

  let granTotal = 0;
  let totalCeldas = `<td class="py-2.5 px-3 text-left">Total</td>`;
  meses.forEach(m => {
    let totalMes = 0;
    rutas.forEach(ruta => {
      const porMes = porAsesor.get(ruta);
      totalMes += (porMes && porMes.get(m)) || 0;
    });
    granTotal += totalMes;
    totalCeldas += `<td class="py-2.5 px-3 text-center">${totalMes}</td>`;
  });
  totalCeldas += `<td class="py-2.5 px-3 text-center bg-slate-900">${granTotal}</td>`;
  document.getElementById("cobertura-total-row").innerHTML = totalCeldas;
}

/* ===================== 6b. ANALYTICS: PERÍODOS, FILTROS Y DETALLES ===================== */
const fechaISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fechaCorta = (iso) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "";
const valorFiltro = (id) => (document.getElementById(id) || { value: "" }).value;

// Botones de período rápido (activan la comparación con el período anterior).
function setRangoRapido(tipo) {
  const hoy = new Date();
  let ini = "", fin = "";
  if (tipo === "7" || tipo === "30") { const d = new Date(hoy); d.setDate(d.getDate() - Number(tipo) + 1); ini = fechaISO(d); fin = fechaISO(hoy); }
  else if (tipo === "MES") { ini = fechaISO(new Date(hoy.getFullYear(), hoy.getMonth(), 1)); fin = fechaISO(hoy); }
  else if (tipo === "MES_ANT") { ini = fechaISO(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)); fin = fechaISO(new Date(hoy.getFullYear(), hoy.getMonth(), 0)); }
  document.getElementById("filter-fecha-inicio").value = ini;
  document.getElementById("filter-fecha-fin").value = fin;
  aplicarFiltrosDashboard();
}

// Período anterior de la misma duración, justo antes del elegido (necesita "Desde").
function periodoAnterior() {
  const ini = valorFiltro("filter-fecha-inicio");
  if (!ini) return null;
  const fin = valorFiltro("filter-fecha-fin") || fechaISO(new Date());
  const d = (s) => new Date(`${s}T12:00:00`);
  const dias = Math.round((d(fin) - d(ini)) / 86400000) + 1;
  if (dias < 1) return null;
  const finAnt = d(ini); finAnt.setDate(finAnt.getDate() - 1);
  const iniAnt = new Date(finAnt); iniAnt.setDate(iniAnt.getDate() - dias + 1);
  return { ini: fechaISO(iniAnt), fin: fechaISO(finAnt), dias };
}

function pintarTextoComparacion() {
  const per = periodoAnterior();
  document.getElementById("texto-periodo-comparacion").innerHTML = per
    ? `<i class="fa-solid fa-arrow-right-arrow-left text-blue-600 mr-1"></i>Comparando con el período anterior: <b>${fechaCorta(per.ini)}–${fechaCorta(per.fin)}</b> (${per.dias} día${per.dias === 1 ? "" : "s"})`
    : `Elige un período (o «Desde») para comparar cada indicador con el período anterior.`;
}

// Variación de un KPI. modo: "pct" (variación %), "pts" (puntos), "num" (diferencia).
// bueno: "sube" | "baja" | null (neutro, p. ej. precios).
function pintarDelta(id, actual, anterior, { modo = "pct", bueno = null, dec = 1 } = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!periodoAnterior()) { el.innerHTML = ""; return; }
  if (actual == null || anterior == null || (modo === "pct" && !anterior)) { el.innerHTML = `<span class="text-gray-400">— sin datos del período anterior</span>`; return; }
  const d = modo === "pct" ? (actual - anterior) / anterior * 100 : actual - anterior;
  const plano = Math.abs(d) < 0.05;
  const flecha = plano ? "=" : d > 0 ? "▲" : "▼";
  const color = plano || !bueno ? "text-slate-500" : ((d > 0) === (bueno === "sube") ? "text-emerald-600" : "text-rose-600");
  const valor = `${d > 0 ? "+" : ""}${d.toFixed(modo === "num" ? dec : 1)}${modo === "pct" ? "%" : modo === "pts" ? " pts" : ""}`;
  el.innerHTML = `<span class="${color} font-bold">${flecha} ${plano ? "Igual" : valor}</span> <span class="text-gray-400">vs anterior</span>`;
}

function kpisPrecios(data) {
  if (!data.length) return { min: null, max: null, avg: null, count: 0, sura: null, comp: null, diff: null };
  const p = data.map(r => r.precio);
  const prom = (l) => l.length ? l.reduce((a, r) => a + r.precio, 0) / l.length : null;
  const sura = prom(data.filter(r => r.tipo === "SURA")), comp = prom(data.filter(r => r.tipo === "COMPETENCIA"));
  return { min: Math.min(...p), max: Math.max(...p), avg: p.reduce((a, b) => a + b, 0) / p.length, count: data.length, sura, comp, diff: sura != null && comp ? (sura - comp) / comp * 100 : null };
}

function pintarDeltasPrecios(actual) {
  pintarTextoComparacion();
  const per = periodoAnterior();
  const ant = per ? kpisPrecios(obtenerDataFiltrada(per).filter(r => r.precio > 0 && !esRegistroInventario(r))) : {};
  pintarDelta("kpi-min-precio-delta", actual.min, ant.min);
  pintarDelta("kpi-max-precio-delta", actual.max, ant.max);
  pintarDelta("kpi-avg-precio-delta", actual.avg, ant.avg);
  pintarDelta("kpi-count-precios-delta", actual.count, ant.count || null, { bueno: "sube" });
  pintarDelta("kpi-diff-delta", actual.diff, ant.diff, { modo: "pts" });
}

function kpisAnaquel(visitas) {
  let total = 0, disponibles = 0, agotados = 0, unidades = 0;
  visitas.forEach(v => Object.values(v.items || {}).forEach(it => {
    if (!it.status) return;
    total++; if (it.status !== "AGOTADO") disponibles++; else agotados++;
    unidades += Number(it.unidades) || 0;
  }));
  return {
    total, osa: total ? disponibles / total * 100 : null, oos: agotados, prom: total ? unidades / total : null,
    visitas: visitas.filter(v => Object.values(v.items || {}).some(it => it.status)).length,
  };
}

function pintarDeltasAnaquel(actual) {
  pintarTextoComparacion();
  const per = periodoAnterior();
  const ant = per ? kpisAnaquel(chequeosFiltrados(per)) : {};
  const hay = ant.total > 0;
  pintarDelta("kpi-osa-delta", actual.osa, hay ? ant.osa : null, { modo: "pts", bueno: "sube" });
  pintarDelta("kpi-oos-delta", actual.oos, hay ? ant.oos : null, { modo: "num", bueno: "baja", dec: 0 });
  pintarDelta("kpi-prom-unidades-delta", actual.prom, hay ? ant.prom : null, { modo: "num", bueno: "sube" });
  pintarDelta("kpi-visitas-delta", actual.visitas, hay ? ant.visitas : null, { bueno: "sube" });
}

/* ---------- 6) Cobertura del chequeo por asesor (solo Administrador) ---------- */
function renderCoberturaChequeo(visitas) {
  if (sesionTipo !== "ADMIN") return;
  const conDatos = visitas.filter(v => Object.values(v.items || {}).some(it => it.status));
  const meses = [...new Set(conDatos.map(v => (v.fecha || "").slice(0, 7)))].filter(Boolean).sort();
  const etiquetaMes = (m) => { const [a, mm] = m.split("-"); return `${NOMBRES_MES[parseInt(mm, 10) - 1]} ${a}`; };
  const porAsesor = new Map();
  conDatos.forEach(v => {
    const ruta = v.asesorCodigo || "(Sin asignar)", mes = v.fecha.slice(0, 7);
    if (!porAsesor.has(ruta)) porAsesor.set(ruta, new Map());
    porAsesor.get(ruta).set(mes, (porAsesor.get(ruta).get(mes) || 0) + 1);
  });
  const filtroAsesor = valorFiltro("filter-asesor");
  const nombres = new Map(MAESTRO_VENDEDORES.map(v => [v.cod, v.nombre]));
  const rutas = [...new Set([...MAESTRO_VENDEDORES.map(v => v.cod).filter(Boolean), ...porAsesor.keys()])]
    .filter(r => !filtroAsesor || r === filtroAsesor).sort();
  document.getElementById("cobertura-chequeo-header").innerHTML = `<th class="py-2.5 px-3 text-left">Ruta Asesor</th>` +
    meses.map(m => `<th class="py-2.5 px-3 text-center">${etiquetaMes(m)}</th>`).join("") + `<th class="py-2.5 px-3 text-center bg-slate-200 text-slate-800">Total</th>`;
  document.getElementById("cobertura-chequeo-body").innerHTML = rutas.length ? rutas.map(ruta => {
    const pm = porAsesor.get(ruta); let tot = 0;
    const celdas = meses.map(m => { const n = pm && pm.get(m); if (n) tot += n; return `<td class="py-2 px-3 text-center">${n || "-"}</td>`; }).join("");
    return `<tr class="hover:bg-blue-50/50${pm ? "" : " text-gray-400 italic"}"><td class="py-2 px-3 font-bold text-gray-800">${escHtml(ruta)}${nombres.get(ruta) ? `<span class="block text-[10px] font-normal text-gray-500">${escHtml(nombres.get(ruta))}</span>` : ""}</td>${celdas}<td class="py-2 px-3 text-center bg-slate-50 font-black">${tot}</td></tr>`;
  }).join("") : `<tr><td colspan="${meses.length + 2}" class="py-6 text-center text-gray-400 italic">Sin asesores para este filtro.</td></tr>`;
  let gran = 0;
  document.getElementById("cobertura-chequeo-total").innerHTML = `<td class="py-2.5 px-3">Total</td>` + meses.map(m => {
    const n = rutas.reduce((a, r) => a + ((porAsesor.get(r) && porAsesor.get(r).get(m)) || 0), 0); gran += n;
    return `<td class="py-2.5 px-3 text-center">${n}</td>`;
  }).join("") + `<td class="py-2.5 px-3 text-center bg-slate-900">${gran}</td>`;
}

/* ---------- 7) Fotos del anaquel ---------- */
const MAX_FOTOS_LISTA = 30;
let fotosChequeoEnPantalla = [];
function renderFotosChequeo(visitas) {
  const conFoto = visitas.filter(v => v.tieneFoto).sort((a, b) => b.fecha.localeCompare(a.fecha) || (a.clienteNombre || "").localeCompare(b.clienteNombre || "", "es"));
  fotosChequeoEnPantalla = conFoto.slice(0, MAX_FOTOS_LISTA);
  document.getElementById("fotos-chequeo-total").textContent = conFoto.length
    ? `${conFoto.length} visita${conFoto.length === 1 ? "" : "s"} con foto${conFoto.length > MAX_FOTOS_LISTA ? ` · mostrando las ${MAX_FOTOS_LISTA} más recientes` : ""}` : "";
  document.getElementById("lista-fotos-chequeo").innerHTML = fotosChequeoEnPantalla.length ? fotosChequeoEnPantalla.map((v, i) => {
    const r = kpisAnaquel([v]);
    return `<div class="flex items-center justify-between gap-3 border border-gray-100 rounded-xl px-3 py-2.5 hover:bg-gray-50">
      <div class="flex items-center gap-3 min-w-0">
        <div class="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center flex-shrink-0"><i class="fa-solid fa-image"></i></div>
        <div class="min-w-0"><p class="text-xs font-bold text-gray-900 truncate">${escHtml(v.clienteNombre || v.clienteCodigo)}</p>
        <p class="text-[11px] text-gray-500">${escHtml(v.fecha)} · ${escHtml(v.asesorCodigo || "—")} · ${r.total} SKU · ${r.oos} agotado${r.oos === 1 ? "" : "s"}</p></div>
      </div>
      <button type="button" onclick="verFotoChequeo(${i})" class="flex-shrink-0 text-blue-600 hover:bg-blue-50 font-bold px-3 py-1.5 rounded-lg text-xs border border-blue-200 transition">Ver foto</button>
    </div>`;
  }).join("") : `<p class="text-center text-xs text-gray-400 py-6">Ninguna visita filtrada tiene foto del anaquel.</p>`;
}

async function verFotoChequeo(i) {
  const v = fotosChequeoEnPantalla[i];
  if (!v) return;
  let foto = await idbGet(claveFotoAnaquel(v.visitKey)).catch(() => null);
  if (!foto && dbNube) {
    try {
      const doc = await dbNube.collection("chequeosAnaquel").doc(v.visitKey).collection("foto").doc("principal").get();
      foto = doc.exists ? doc.data().fotoDataUrl : null;
    } catch (e) { console.warn("[DataCheck] No se pudo leer la foto:", e); }
  }
  if (foto) mostrarImagenAmpliada(foto);
  else mostrarAlerta(dbNube ? "La foto de esta visita todavía no llegó a la nube (el asesor debe sincronizar)." : "No hay conexión con la nube para descargar la foto.", "info");
}

/* ---------- 8) Índice de precio SURA vs Competencia por sublínea ---------- */
// Compara presentaciones del mismo Size Unificado: índice = SURA / Competencia × 100.
// Usa la mediana (precio típico) para que un error de captura no mueva el índice.
const mediana = (l) => { const o = [...l].sort((a, b) => a - b), n = o.length; return n % 2 ? o[(n - 1) / 2] : (o[n / 2 - 1] + o[n / 2]) / 2; };
function renderIndicePrecioSublinea(data) {
  const prom = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  const g = {};
  data.forEach(r => {
    if (r.tipo !== "SURA" && r.tipo !== "COMPETENCIA") return;
    const k = `${r.categoria}|${r.sublinea}`;
    g[k] = g[k] || { cat: r.categoria, sub: r.sublinea, sizes: {}, SURA: [], COMPETENCIA: [] };
    g[k][r.tipo].push(r.precio);
    const s = normTxt(r.size) || "—";
    g[k].sizes[s] = g[k].sizes[s] || { SURA: [], COMPETENCIA: [] };
    g[k].sizes[s][r.tipo].push(r.precio);
  });
  const filas = Object.values(g).map(x => {
    const ratios = Object.values(x.sizes).filter(s => s.SURA.length && s.COMPETENCIA.length).map(s => mediana(s.SURA) / mediana(s.COMPETENCIA));
    if (!ratios.length) return null;
    return { ...x, indice: prom(ratios) * 100, nSizes: ratios.length, pSura: mediana(x.SURA), pComp: mediana(x.COMPETENCIA) };
  }).filter(Boolean).sort((a, b) => b.indice - a.indice);
  const chip = (i) => {
    const t = i > 105 ? ["bg-rose-100 text-rose-700", "más caro"] : i < 95 ? ["bg-emerald-100 text-emerald-800", "más barato"] : ["bg-slate-100 text-slate-700", "en línea"];
    return `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-black ${t[0]}">${Math.round(i)}<span class="font-medium">${t[1]}</span></span>`;
  };
  document.getElementById("tabla-indice-precio").innerHTML = filas.length ? filas.map(f => `
    <tr class="hover:bg-gray-50">
      <td class="${TD_ANAQUEL}"><span class="block text-[10px] font-bold text-gray-400">${escHtml(f.cat || "")}</span><span class="font-medium text-gray-900">${escHtml(nombreLegible(f.sub || ""))}</span></td>
      <td class="${TD_ANAQUEL} text-right">${chip(f.indice)}</td>
      <td class="${TD_ANAQUEL}"><div class="h-2 bg-gray-100 rounded-full relative w-32"><div class="absolute inset-y-0 left-1/2 w-px bg-slate-400"></div><div class="absolute inset-y-0 rounded-full ${f.indice > 100 ? "bg-rose-400 left-1/2" : "bg-emerald-500 right-1/2"}" style="width:${Math.min(50, Math.abs(f.indice - 100) / 50 * 50)}%"></div></div></td>
      <td class="${TD_ANAQUEL} text-right font-bold text-blue-700">$${f.pSura.toFixed(2)}</td>
      <td class="${TD_ANAQUEL} text-right">$${f.pComp.toFixed(2)}</td>
      <td class="${TD_ANAQUEL} text-right text-gray-500">${f.nSizes}</td>
    </tr>`).join("") : `<tr><td colspan="6" class="px-3 py-6 text-center text-xs text-gray-400">No hay sublíneas con precios SURA y de competencia del mismo Size Unificado para estos filtros.</td></tr>`;
}

/* ---------- 9) Evolución del precio por producto (semanal) ---------- */
let chartEvolucionProducto = null;
const lunesDe = (iso) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return fechaISO(d); };
function renderEvolucionProducto(data) {
  const sel = document.getElementById("filter-evolucion-producto");
  const conteo = {};
  data.forEach(r => { conteo[r.producto] = conteo[r.producto] || { n: 0, tipo: r.tipo }; conteo[r.producto].n++; });
  const productos = Object.keys(conteo).sort((a, b) => (conteo[a].tipo !== "SURA") - (conteo[b].tipo !== "SURA") || a.localeCompare(b, "es"));
  const previo = sel.value;
  sel.innerHTML = productos.length ? productos.map(p => `<option value="${escHtml(p)}">${conteo[p].tipo === "SURA" ? "SURA · " : ""}${escHtml(nombreLegible(p))} (${conteo[p].n})</option>`).join("") : `<option value="">Sin precios para estos filtros</option>`;
  const masTomado = productos.filter(p => conteo[p].tipo === "SURA").sort((a, b) => conteo[b].n - conteo[a].n)[0] || productos[0] || "";
  sel.value = productos.includes(previo) ? previo : masTomado;
  const prod = sel.value;
  const resumen = document.getElementById("evolucion-producto-resumen");
  if (chartEvolucionProducto) { chartEvolucionProducto.destroy(); chartEvolucionProducto = null; }
  if (!prod) { resumen.textContent = ""; return; }
  const ref = data.find(r => r.producto === prod);
  const otroTipo = ref.tipo === "SURA" ? "COMPETENCIA" : "SURA";
  const semanas = {};
  data.forEach(r => {
    const esProd = r.producto === prod;
    const esRef = !esProd && r.tipo === otroTipo && normTxt(r.sublinea) === normTxt(ref.sublinea) && normTxt(r.categoria) === normTxt(ref.categoria);
    if (!esProd && !esRef) return;
    const w = lunesDe(r.fecha);
    semanas[w] = semanas[w] || { p: [], c: [] };
    (esProd ? semanas[w].p : semanas[w].c).push(r.precio);
  });
  const ws = Object.keys(semanas).sort();
  const prom = (l) => l.length ? +(l.reduce((a, b) => a + b, 0) / l.length).toFixed(2) : null;
  const serieP = ws.map(w => prom(semanas[w].p)), serieC = ws.map(w => prom(semanas[w].c));
  const conDato = serieP.filter(x => x != null);
  if (conDato.length >= 2) {
    const v = (conDato[conDato.length - 1] - conDato[0]) / conDato[0] * 100;
    resumen.innerHTML = `Primera semana $${conDato[0].toFixed(2)} → última $${conDato[conDato.length - 1].toFixed(2)}: <b class="${Math.abs(v) < 0.05 ? "text-slate-600" : v > 0 ? "text-rose-600" : "text-emerald-600"}">${v > 0 ? "+" : ""}${v.toFixed(1)}%</b>`;
  } else resumen.textContent = conDato.length ? "Solo hay una semana con precio de este producto." : "";
  if (typeof Chart === "undefined") return;
  chartEvolucionProducto = new Chart(document.getElementById("chart-evolucion-producto"), {
    type: "line",
    data: {
      labels: ws.map(w => `Sem. ${fechaCorta(w)}`),
      datasets: [
        { label: nombreLegible(prod), data: serieP, borderColor: "#2b59e0", backgroundColor: "rgba(43,89,224,0.1)", tension: 0.3, spanGaps: true, fill: true },
        { label: `Promedio ${otroTipo === "SURA" ? "SURA" : "competencia"} en ${nombreLegible(ref.sublinea || "")}`, data: serieC, borderColor: "#9e9ca6", borderDash: [5, 4], tension: 0.3, spanGaps: true },
      ],
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { tooltip: { mode: "index", intersect: false } }, scales: { y: { ticks: { callback: v => "$" + Number(v).toFixed(2) } } } },
  });
}

/* ---------- 10) Precios raros (posibles errores de captura) ---------- */
const DESVIO_PRECIO_RARO = 0.5; // ±50% de la mediana del producto
const MIN_REGISTROS_PRECIO_RARO = 4;
function renderPreciosRaros(data) {
  const porProd = {};
  data.forEach(r => (porProd[r.producto] = porProd[r.producto] || []).push(r));
  const raros = [];
  Object.values(porProd).forEach(lista => {
    if (lista.length < MIN_REGISTROS_PRECIO_RARO) return;
    const m = mediana(lista.map(r => r.precio));
    lista.forEach(r => { const d = (r.precio - m) / m; if (Math.abs(d) >= DESVIO_PRECIO_RARO) raros.push({ r, m, d }); });
  });
  raros.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  document.getElementById("precios-raros-total").textContent = raros.length ? `${raros.length} precio${raros.length === 1 ? "" : "s"} para revisar` : "";
  document.getElementById("tabla-precios-raros").innerHTML = raros.length ? raros.slice(0, 50).map(({ r, m, d }) => `
    <tr class="hover:bg-gray-50">
      <td class="${TD_ANAQUEL} whitespace-nowrap text-gray-600">${escHtml(r.fecha)}</td>
      <td class="${TD_ANAQUEL}"><span class="font-medium text-gray-900">${escHtml(r.nombreCliente || r.codCliente || "")}</span><span class="block text-[10px] text-gray-500">${escHtml(r.codCliente || "")} · ${escHtml(r.rutaAsesor || "—")}</span></td>
      <td class="${TD_ANAQUEL}"><span class="block text-[10px] font-bold ${r.tipo === "SURA" ? "text-blue-600" : "text-gray-500"}">${escHtml(r.marca || "")} · ${escHtml(nombreLegible(r.sublinea || ""))}</span><span class="text-gray-900">${escHtml(nombreLegible(r.producto))}</span></td>
      <td class="${TD_ANAQUEL} text-right font-black">$${r.precio.toFixed(2)}</td>
      <td class="${TD_ANAQUEL} text-right text-gray-600">$${m.toFixed(2)}</td>
      <td class="${TD_ANAQUEL} text-right"><span class="px-2 py-0.5 rounded-full text-[11px] font-black ${d > 0 ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"}">${d > 0 ? "+" : ""}${Math.round(d * 100)}%</span></td>
    </tr>`).join("") : `<tr><td colspan="6" class="px-3 py-6 text-center text-xs text-gray-400">No hay precios que se alejen ${DESVIO_PRECIO_RARO * 100}% o más de la mediana de su producto (se revisan productos con ${MIN_REGISTROS_PRECIO_RARO} o más precios).</td></tr>`;
}

/* ===================== 7. EXPORTACIÓN Y ADMINISTRACIÓN ===================== */
// Bultos -> unidades con "Unidades por Bulto" de la maestra; vacío si no se conoce.
function totalEnUnidades(r) {
  if (!(r.cantidad > 0)) return "";
  if (r.unidadMedida !== "BULTOS") return r.cantidad;
  if (r.unidadesPorBulto > 0) return r.cantidad * r.unidadesPorBulto;
  const p = MAESTRO_CATALOGO_SURA.find(x => x.producto === r.producto) || MAESTRO_PRODUCTOS.find(x => x.producto === r.producto);
  return p && p.unidadesPorBulto > 0 ? r.cantidad * p.unidadesPorBulto : "";
}

async function exportarExcel() {
  const dataFiltrada = obtenerDataFiltrada();
  const chequeos = filasExcelChequeos();
  if (!dataFiltrada.length && !chequeos.length) { await mostrarAlerta("Sin registros.", "info"); return; }
  // Registros antiguos (capturados antes de guardar "size" por registro) recurren
  // al maestro de productos actual como respaldo para no dejar la columna vacía.
  const sizePorProducto = new Map(MAESTRO_PRODUCTOS.map(p => [p.producto, p.size]));
  const columnasBase = (r) => ({
    "Fecha": r.fecha, "Cód. Cliente": r.codCliente, "Cliente": r.nombreCliente, "Ruta Asesor": r.rutaAsesor || "",
    "Canal": r.canal, "Región": r.region, "Estado": r.estado, "Ciudad": r.ciudad,
    "Categoría": r.categoria, "Sublínea": r.sublinea, "Producto": r.producto, "Marca": r.marca,
    "SizeUnificado": r.size || sizePorProducto.get(r.producto) || "",
    "Tipo": r.tipo,
  });
  const precios = dataFiltrada.filter(r => !esRegistroInventario(r)).map(r => ({
    ...columnasBase(r),
    "Precio ($)": r.precio > 0 ? r.precio : "",
    "Presencia en Anaquel": presenciaDeRegistro(r) === "SI" ? "Está" : "No está",
  }));
  const inventario = dataFiltrada.filter(esRegistroInventario).map(r => ({
    "Código SURA": r.codigoArticulo || "",
    ...columnasBase(r),
    "Presencia en Anaquel": presenciaDeRegistro(r) === "SI" ? "Está" : "No está",
    "Cantidad en Anaquel": r.cantidad > 0 ? r.cantidad : "",
    "Unidad de Medida": r.cantidad > 0 ? (r.unidadMedida === "BULTOS" ? "Bultos" : "Unidades") : "",
    "Total en Unidades": totalEnUnidades(r),
  }));
  const wb = XLSX.utils.book_new();
  if (precios.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(precios), "Precios");
  if (inventario.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(inventario), "Inventario SURA");
  if (chequeos.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(chequeos), "Chequeo Anaquel");
  XLSX.writeFile(wb, `DataCheck_${new Date().toISOString().split('T')[0]}.xlsx`);
}

/* ===================== 9. SINCRONIZACIÓN CON LA NUBE (Firebase Firestore) =====================
   Todo precio se guarda PRIMERO en localStorage (así el asesor sigue trabajando
   sin señal). Si Firebase está configurado (ver firebase-config.js) y hay
   conexión, cada registro nuevo se sube a la colección "registrosPrecios" de
   Firestore. Administrador y BI leen de ahí (todos los asesores combinados),
   no de su propio localStorage.
   Si no configuras Firebase, la app sigue funcionando 100% local, como antes.
   -------------------------------------------------------------------------------- */
let dbNube = null;
let unsubscribeAnalyticsEnVivo = null;

function inicializarFirebase() {
  if (typeof FIREBASE_CONFIG === "undefined" || !FIREBASE_CONFIG.apiKey || FIREBASE_CONFIG.apiKey.startsWith("TU_")) {
    console.warn("[DataCheck] Firebase no configurado (ver firebase-config.js): Administrador/BI solo verán los datos de ESTE dispositivo.");
    return;
  }
  try {
    firebase.initializeApp(FIREBASE_CONFIG);
    dbNube = firebase.firestore();
  } catch (err) {
    console.error("[DataCheck] Error al inicializar Firebase:", err);
  }
}

async function subirRegistroANube(registro) {
  if (!dbNube) return;
  try {
    await dbNube.collection("registrosPrecios").doc(String(registro.id)).set(registro);
    registro.synced = true;
    guardarLocal('registrosPrecios', JSON.stringify(registrosPreciosDB));
  } catch (err) {
    console.warn("[DataCheck] No se pudo sincronizar el registro " + registro.id + " (se reintentará cuando haya conexión):", err.message);
  }
}

async function sincronizarPendientes() {
  if (!dbNube || !navigator.onLine) return;
  const pendientes = registrosPreciosDB.filter(r => !r.synced);
  for (const r of pendientes) {
    await subirRegistroANube(r);
  }
}

// Ante duplicados (mismo cliente+producto+fecha subido más de una vez por
// reintentos), se queda con el registro de "id" más alto -> mismo criterio
// que usa guardarPreciosToma() al sobreescribir localmente.
function deduplicarRegistros(registros) {
  const porClave = new Map();
  registros.forEach(r => {
    const clave = `${r.codCliente}|${r.producto}|${r.fecha}|${esRegistroInventario(r) ? "INV" : "PRECIO"}`;
    const actual = porClave.get(clave);
    if (!actual || Number(r.id) > Number(actual.id)) porClave.set(clave, r);
  });
  return [...porClave.values()];
}

// Administrador y BI: escuchan la nube en vivo mientras el Dashboard está
// abierto, así ven las capturas de todos los asesores sin recargar la página.
function suscribirseAnalyticsEnVivo() {
  if (!dbNube) { cargarRegistrosDesdeNubeUnaVez(); return; }
  desuscribirseAnalyticsEnVivo();
  unsubscribeAnalyticsEnVivo = dbNube.collection("registrosPrecios").onSnapshot(
    snapshot => {
      registrosPreciosDB = deduplicarRegistros(snapshot.docs.map(d => d.data()));
      poblarFiltrosVisualizador();
      actualizarVisualizadorAnalytics();
    },
    err => console.error("[DataCheck] Error en la suscripción en vivo a Analytics:", err)
  );
}

function desuscribirseAnalyticsEnVivo() {
  if (unsubscribeAnalyticsEnVivo) { unsubscribeAnalyticsEnVivo(); unsubscribeAnalyticsEnVivo = null; }
}

// Fallback si Firebase no está configurado: no hay nube, así que Admin/BI
// simplemente ven lo que haya en el localStorage de ESTE dispositivo.
function cargarRegistrosDesdeNubeUnaVez() {
  poblarFiltrosVisualizador();
  actualizarVisualizadorAnalytics();
}

/* ================== 10. SINCRONIZACIÓN DE MAESTROS Y ORDEN (Admin) ==================
   Los Excel que sube el Administrador (Clientes, Vendedores, Productos), el
   orden de listados, y las imágenes de referencia de productos, se guardan
   también en Firestore para que TODOS los dispositivos los reciban, no solo
   el que hizo la carga. Los maestros grandes (clientes, productos) se parten
   en "chunks" para no pasar el límite de 1MB por documento de Firestore.
   Cada dispositivo revisa al iniciar un documento liviano de versión; si
   cambió desde la última vez, recién ahí descarga los datos nuevos.
   Si Firebase no está configurado, todo sigue funcionando 100% local: el
   Excel/imagen/orden solo se aplica en ESTE navegador, como ya pasaba antes.
   ------------------------------------------------------------------------------------ */
const TAMANO_CHUNK_MAESTRO = 800;

async function subirMaestroANube(nombreMaestro, datosArray) {
  if (!dbNube) return false;
  try {
    const metaRef = dbNube.collection("maestroMeta").doc(nombreMaestro);
    const metaActual = await metaRef.get();
    const chunksAnteriores = metaActual.exists ? (metaActual.data().chunks || 0) : 0;

    const chunks = [];
    for (let i = 0; i < datosArray.length; i += TAMANO_CHUNK_MAESTRO) chunks.push(datosArray.slice(i, i + TAMANO_CHUNK_MAESTRO));

    await Promise.all(chunks.map((c, i) => dbNube.collection("maestro_" + nombreMaestro).doc("chunk_" + i).set({ items: c })));
    // Borra chunks sobrantes si esta carga tiene menos filas que la anterior.
    const borrados = [];
    for (let i = chunks.length; i < chunksAnteriores; i++) borrados.push(dbNube.collection("maestro_" + nombreMaestro).doc("chunk_" + i).delete());
    await Promise.all(borrados);

    const nuevaVersion = (metaActual.exists ? (metaActual.data().version || 0) : 0) + 1;
    await metaRef.set({ version: nuevaVersion, chunks: chunks.length, total: datosArray.length, actualizadoEn: new Date().toISOString() });
    return true;
  } catch (err) {
    console.error(`[DataCheck] No se pudo sincronizar el maestro "${nombreMaestro}" a la nube:`, err);
    return false;
  }
}

// Revisa si hay una versión más nueva en Firestore que la que ya se tiene
// cacheada en este dispositivo; solo descarga los chunks si cambió.
async function descargarMaestroDeNubeSiCambio(nombreMaestro) {
  if (!dbNube) return null;
  try {
    const metaSnap = await dbNube.collection("maestroMeta").doc(nombreMaestro).get();
    if (!metaSnap.exists) return null;
    const meta = metaSnap.data();
    const versionLocal = parseInt(localStorage.getItem(`maestro_${nombreMaestro}_version`) || "0", 10);
    if (meta.version === versionLocal) return null; // ya está al día

    const chunkDocs = await Promise.all(
      Array.from({ length: meta.chunks }, (_, i) => dbNube.collection("maestro_" + nombreMaestro).doc("chunk_" + i).get())
    );
    const datos = chunkDocs.flatMap(d => (d.exists ? d.data().items : []));
    guardarLocal(`maestro_${nombreMaestro}_version`, String(meta.version));
    return datos;
  } catch (err) {
    console.warn(`[DataCheck] No se pudo revisar actualizaciones del maestro "${nombreMaestro}":`, err.message);
    return null;
  }
}

// Se llama una vez al iniciar la app: si Administrador subió algo nuevo desde
// otro dispositivo, actualiza los maestros locales antes de mostrar nada.
async function sincronizarMaestrosDesdeNube() {
  if (!dbNube) return;
  const [nubeProductos, nubeClientes, nubeVendedores, nubeCatalogo] = await Promise.all([
    descargarMaestroDeNubeSiCambio("productos"),
    descargarMaestroDeNubeSiCambio("clientes"),
    descargarMaestroDeNubeSiCambio("vendedores"),
    descargarMaestroDeNubeSiCambio("catalogoSura"),
  ]);
  if (nubeCatalogo) { MAESTRO_CATALOGO_SURA = nubeCatalogo; await idbSet("maestroCatalogoSura", MAESTRO_CATALOGO_SURA).catch(() => {}); }
  if (nubeProductos) { MAESTRO_PRODUCTOS = nubeProductos; guardarLocal('maestroProductos', JSON.stringify(MAESTRO_PRODUCTOS)); }
  if (nubeClientes) { MAESTRO_CLIENTES = nubeClientes; guardarLocal('maestroClientes', JSON.stringify(MAESTRO_CLIENTES)); }
  if (nubeVendedores) { MAESTRO_VENDEDORES = nubeVendedores; guardarLocal('maestroVendedores', JSON.stringify(MAESTRO_VENDEDORES)); }
}

/* ----- Orden de listados: un solo documento liviano (nombres, no objetos) ----- */
async function cargarOrdenListados() {
  const cache = JSON.parse(localStorage.getItem('ordenListados') || 'null');
  if (cache) { ORDEN_CATEGORIAS = cache.categorias || []; ORDEN_SUBLINEAS = cache.sublineas || {}; ORDEN_PRODUCTOS = cache.productos || {}; }
  if (!dbNube) return;
  try {
    const snap = await dbNube.collection("maestroMeta").doc("orden").get();
    if (snap.exists) {
      const d = snap.data();
      ORDEN_CATEGORIAS = d.categorias || [];
      ORDEN_SUBLINEAS = d.sublineas || {};
      ORDEN_PRODUCTOS = d.productos || {};
      guardarLocal('ordenListados', JSON.stringify({ categorias: ORDEN_CATEGORIAS, sublineas: ORDEN_SUBLINEAS, productos: ORDEN_PRODUCTOS }));
    }
  } catch (err) {
    console.warn("[DataCheck] No se pudo cargar el orden de listados desde la nube:", err.message);
  }
}

async function guardarOrdenEnNube() {
  guardarLocal('ordenListados', JSON.stringify({ categorias: ORDEN_CATEGORIAS, sublineas: ORDEN_SUBLINEAS, productos: ORDEN_PRODUCTOS }));
  if (!dbNube) return false;
  try {
    await dbNube.collection("maestroMeta").doc("orden").set({
      categorias: ORDEN_CATEGORIAS, sublineas: ORDEN_SUBLINEAS, productos: ORDEN_PRODUCTOS, actualizadoEn: new Date().toISOString(),
    });
    return true;
  } catch (err) {
    console.error("[DataCheck] No se pudo sincronizar el orden de listados a la nube:", err);
    return false;
  }
}

/* ----- Imágenes de referencia de productos -----
   Un índice liviano (solo la lista de nombres de producto que SÍ tienen
   imagen) se descarga una vez al iniciar. La imagen en sí (base64,
   comprimida a ~300px) se descarga bajo demanda, la primera vez que ese
   producto se muestra en la tabla de captura, y se guarda en IndexedDB
   para no volver a pedirla. */
let IMAGENES_PRODUCTOS_INDICE = new Set();

function slugProducto(nombreProducto) {
  return (nombreProducto || "").toString().trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 300) || "PRODUCTO";
}

async function cargarIndiceImagenesProductos() {
  const cache = JSON.parse(localStorage.getItem('imagenesProductosIndice') || 'null');
  if (cache) IMAGENES_PRODUCTOS_INDICE = new Set(cache);
  if (!dbNube) return;
  try {
    const snap = await dbNube.collection("maestroMeta").doc("imagenesProductos").get();
    if (snap.exists) {
      IMAGENES_PRODUCTOS_INDICE = new Set(snap.data().slugs || []);
      guardarLocal('imagenesProductosIndice', JSON.stringify([...IMAGENES_PRODUCTOS_INDICE]));
    }
  } catch (err) {
    console.warn("[DataCheck] No se pudo cargar el índice de imágenes de productos:", err.message);
  }
}

// Redimensiona/comprime una imagen subida por el Administrador a un JPEG
// pequeño en base64, para que quepa cómodo en un documento de Firestore.
// Muchas fotos de catálogo traen el producto chiquito, rodeado de un margen
// blanco grande. Esto detecta ese margen para recortarlo antes de comprimir,
// usando un "relleno por conexión" (flood fill) que arranca desde el marco
// exterior de la foto: solo se marca como fondo el blanco que está REALMENTE
// conectado al borde. Así, si el producto tiene partes blancas (ej. una tapa
// blanca), esas partes NO se recortan por error -- a diferencia de escanear
// fila por fila, que sí las confundía con el margen y las cortaba.
// Si no encuentra margen que recortar (fondo no blanco, foto ya ajustada,
// etc.) devuelve null y se usa la imagen completa, sin riesgo de romper nada.
function recortarFondoBlanco(canvas, tolerancia = 10) {
  const w = canvas.width, h = canvas.height;
  if (w < 20 || h < 20) return null;
  const ctx = canvas.getContext("2d");
  const { data } = ctx.getImageData(0, 0, w, h);
  const esParecidoAlBlanco = (idxPixel) => {
    const i = idxPixel * 4;
    return data[i] >= 255 - tolerancia && data[i + 1] >= 255 - tolerancia && data[i + 2] >= 255 - tolerancia;
  };

  const esFondo = new Uint8Array(w * h);
  const visitado = new Uint8Array(w * h);
  const colaX = new Int32Array(w * h);
  const colaY = new Int32Array(w * h);
  let colaFin = 0;

  const encolarSiBlanco = (x, y) => {
    const idx = y * w + x;
    if (visitado[idx]) return;
    visitado[idx] = 1;
    if (!esParecidoAlBlanco(idx)) return;
    esFondo[idx] = 1;
    colaX[colaFin] = x; colaY[colaFin] = y; colaFin++;
  };

  // Semillas: todo el marco exterior de la foto.
  for (let x = 0; x < w; x++) { encolarSiBlanco(x, 0); encolarSiBlanco(x, h - 1); }
  for (let y = 0; y < h; y++) { encolarSiBlanco(0, y); encolarSiBlanco(w - 1, y); }

  for (let i = 0; i < colaFin; i++) {
    const x = colaX[i], y = colaY[i];
    if (x > 0) encolarSiBlanco(x - 1, y);
    if (x < w - 1) encolarSiBlanco(x + 1, y);
    if (y > 0) encolarSiBlanco(x, y - 1);
    if (y < h - 1) encolarSiBlanco(x, y + 1);
  }

  let left = w, right = -1, top = h, bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!esFondo[y * w + x]) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < left || bottom < top) return null; // toda la imagen se detectó como fondo

  // Deja un margen pequeño alrededor del producto (no pegarlo al borde).
  const margenX = Math.round((right - left) * 0.05) + 2;
  const margenY = Math.round((bottom - top) * 0.05) + 2;
  left = Math.max(0, left - margenX);
  right = Math.min(w - 1, right + margenX);
  top = Math.max(0, top - margenY);
  bottom = Math.min(h - 1, bottom + margenY);
  const cropW = right - left + 1, cropH = bottom - top + 1;
  if (cropW < 10 || cropH < 10 || (cropW === w && cropH === h)) return null;
  return { x: left, y: top, w: cropW, h: cropH };
}

function comprimirImagenABase64(archivo, ladoMax = 320, calidad = 0.6) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const lector = new FileReader();
    lector.onerror = reject;
    lector.onload = () => {
      img.onerror = reject;
      img.onload = () => {
        // 1) Dibuja la imagen a un tamaño de trabajo (para detectar el
        // margen blanco sin escanear fotos gigantes).
        const escalaTrabajo = Math.min(1, 640 / Math.max(img.width, img.height));
        const canvasTrabajo = document.createElement("canvas");
        canvasTrabajo.width = Math.round(img.width * escalaTrabajo);
        canvasTrabajo.height = Math.round(img.height * escalaTrabajo);
        const ctxTrabajo = canvasTrabajo.getContext("2d");
        ctxTrabajo.fillStyle = "#FFFFFF";
        ctxTrabajo.fillRect(0, 0, canvasTrabajo.width, canvasTrabajo.height);
        ctxTrabajo.drawImage(img, 0, 0, canvasTrabajo.width, canvasTrabajo.height);

        // 2) Recorta el margen blanco (si hay) para que el producto llene
        // el cuadro, en vez de quedar chiquito en el centro.
        const recorte = recortarFondoBlanco(canvasTrabajo) || { x: 0, y: 0, w: canvasTrabajo.width, h: canvasTrabajo.height };

        // 3) Centra ese recorte dentro de un lienzo CUADRADO (rellenando lo
        // que falte con blanco) y lo redimensiona al tamaño final. Si no se
        // forzara a cuadrado, un recorte muy alargado (ej. un frasco alto)
        // se vería "con zoom"/cortado al mostrarse en las miniaturas
        // cuadradas de la lista (que usan object-cover).
        const ladoRecorte = Math.max(recorte.w, recorte.h);
        const escalaFinal = Math.min(1, ladoMax / ladoRecorte);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(ladoRecorte * escalaFinal);
        canvas.height = Math.round(ladoRecorte * escalaFinal);
        const ctx = canvas.getContext("2d");
        // El JPEG de salida no soporta transparencia: si la imagen original
        // (ej. un PNG con fondo transparente) no rellena esto primero, el
        // canvas exporta ese fondo como negro. Se rellena de blanco antes.
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const anchoDestino = Math.round(recorte.w * escalaFinal);
        const altoDestino = Math.round(recorte.h * escalaFinal);
        const offsetX = Math.round((canvas.width - anchoDestino) / 2);
        const offsetY = Math.round((canvas.height - altoDestino) / 2);
        ctx.drawImage(canvasTrabajo, recorte.x, recorte.y, recorte.w, recorte.h, offsetX, offsetY, anchoDestino, altoDestino);
        resolve(canvas.toDataURL("image/jpeg", calidad));
      };
      img.src = lector.result;
    };
    lector.readAsDataURL(archivo);
  });
}

async function subirImagenProducto(nombreProducto, archivo) {
  if (!dbNube) return false;
  await subirImagenProductoSinActualizarIndice(nombreProducto, archivo);
  await dbNube.collection("maestroMeta").doc("imagenesProductos").set({ slugs: [...IMAGENES_PRODUCTOS_INDICE] });
  guardarLocal('imagenesProductosIndice', JSON.stringify([...IMAGENES_PRODUCTOS_INDICE]));
  return true;
}

// Sube la imagen y actualiza el índice EN MEMORIA, pero no escribe el
// documento de índice en Firestore todavía. La usa la subida masiva para
// no reescribir ese documento una vez por cada imagen (sería lento con
// muchos archivos); al final del lote se guarda una sola vez.
async function subirImagenProductoSinActualizarIndice(nombreProducto, archivo) {
  const slug = slugProducto(nombreProducto);
  const base64 = await comprimirImagenABase64(archivo);
  await dbNube.collection("productoImagenes").doc(slug).set({ imagenBase64: base64, actualizadoEn: new Date().toISOString() });
  IMAGENES_PRODUCTOS_INDICE.add(slug);
  await idbSet(`imgProducto_${slug}`, base64).catch(() => {}); // ya que la tenemos, se cachea de una vez en este dispositivo
  return slug;
}

async function quitarImagenProducto(nombreProducto) {
  if (!dbNube) return false;
  const slug = slugProducto(nombreProducto);
  await dbNube.collection("productoImagenes").doc(slug).delete();
  IMAGENES_PRODUCTOS_INDICE.delete(slug);
  await dbNube.collection("maestroMeta").doc("imagenesProductos").set({ slugs: [...IMAGENES_PRODUCTOS_INDICE] });
  guardarLocal('imagenesProductosIndice', JSON.stringify([...IMAGENES_PRODUCTOS_INDICE]));
  await idbDel(`imgProducto_${slug}`);
  return true;
}

function mostrarImagenAmpliada(base64) {
  if (!base64) return;
  document.getElementById("img-ampliada").src = base64;
  document.getElementById("modal-imagen-ampliada").classList.remove("hidden");
}

function cerrarImagenAmpliada() {
  document.getElementById("modal-imagen-ampliada").classList.add("hidden");
}

// Se llama por cada fila de la tabla de captura (screen-4): si el producto
// tiene imagen, la muestra.
async function cargarImagenProductoEnFila(slug) {
  if (!IMAGENES_PRODUCTOS_INDICE.has(slug)) return;
  const base64 = await obtenerImagenProducto(slug);
  if (!base64) return;
  // La fila pudo haberse vuelto a dibujar mientras se esperaba (el usuario cambió
  // de sublínea rápido): se buscan los elementos actuales.
  const img = document.getElementById(`img-prod-${slug}`);
  const placeholder = document.getElementById(`img-prod-${slug}-placeholder`);
  if (img) { img.src = base64; img.classList.remove("hidden"); }
  if (placeholder) placeholder.classList.add("hidden");
}

// Imagen de un producto: primero la copia del dispositivo (IndexedDB); si no está,
// se pide una sola vez a Firestore y se guarda para la próxima.
async function obtenerImagenProducto(slug) {
  const cacheada = await idbGet(`imgProducto_${slug}`);
  if (cacheada) return cacheada;
  if (!dbNube || !IMAGENES_PRODUCTOS_INDICE.has(slug)) return null;
  try {
    const snap = await dbNube.collection("productoImagenes").doc(slug).get();
    if (!snap.exists) return null;
    const base64 = snap.data().imagenBase64;
    await idbSet(`imgProducto_${slug}`, base64).catch(() => {});
    return base64;
  } catch (err) {
    console.warn(`[DataCheck] No se pudo cargar la imagen del producto (${slug}):`, err.message);
    return null;
  }
}

/* ----- Panel de Administrador: imágenes de producto ----- */
function poblarSelectorImagenProductos() {
  const sel = document.getElementById("img-select-producto");
  const productos = MAESTRO_PRODUCTOS.filter(p => p.producto)
    .sort((a, b) => (Number(a.id) || Infinity) - (Number(b.id) || Infinity) || a.producto.localeCompare(b.producto));
  sel.innerHTML = productos.map(p => `<option value="${p.producto}">${p.id ? p.id + " - " : ""}${p.producto}</option>`).join("");
  onCambioSelectorImagenProducto();
}

async function onCambioSelectorImagenProducto() {
  const selector = document.getElementById("img-select-producto");
  const slug = slugProducto(selector.value);
  const img = document.getElementById("img-preview-actual");
  const vacio = document.getElementById("img-preview-vacio");
  const label = document.getElementById("img-preview-label");
  document.getElementById("status-imagen-producto").textContent = "";
  renderProductosSinImagen();
  img.classList.add("hidden"); vacio.classList.remove("hidden");
  label.textContent = IMAGENES_PRODUCTOS_INDICE.has(slug) ? "Cargando..." : "Sin imagen";
  const base64 = await obtenerImagenProducto(slug);
  if (slugProducto(selector.value) !== slug) return; // cambiaron de producto mientras cargaba
  if (base64) {
    img.src = base64; img.classList.remove("hidden"); vacio.classList.add("hidden"); label.textContent = "Imagen actual";
  } else {
    label.textContent = "Sin imagen";
  }
}

// Desplegable con los productos que todavía no tienen imagen; elegir uno lo
// selecciona arriba para subirle la foto directo.
// Lista desplegable con los productos que todavía no tienen imagen. El texto
// se puede seleccionar y copiar (para buscar la foto), y cada fila tiene un
// botón para copiar el nombre y otro para elegirlo arriba y subirle la foto.
let productosSinImagenActual = [];

function renderProductosSinImagen() {
  const lista = document.getElementById("img-sin-imagen-lista");
  if (!lista) return;
  productosSinImagenActual = MAESTRO_PRODUCTOS.filter(p => p.producto && !IMAGENES_PRODUCTOS_INDICE.has(slugProducto(p.producto)))
    .sort((a, b) => (Number(a.id) || Infinity) - (Number(b.id) || Infinity) || a.producto.localeCompare(b.producto));
  const n = productosSinImagenActual.length;
  document.getElementById("img-sin-imagen-titulo").textContent = n ? `Productos sin imagen (${n})` : "Todos los productos tienen imagen";
  document.getElementById("btn-copiar-sin-imagen").classList.toggle("hidden", !n);
  lista.innerHTML = productosSinImagenActual.map((p, i) => `
    <li class="flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-amber-50/60">
      <span class="text-gray-400 font-bold w-10 flex-shrink-0">${p.id ? "#" + escHtml(p.id) : ""}</span>
      <span class="flex-1 min-w-0 text-gray-800 font-semibold select-all break-words">${escHtml(p.producto)}</span>
      <button type="button" onclick="copiarProductoSinImagen(${i}, this)" title="Copiar nombre" class="flex-shrink-0 text-gray-500 hover:text-blue-600 hover:bg-blue-50 w-7 h-7 rounded-md transition"><i class="fa-regular fa-copy"></i></button>
      <button type="button" onclick="elegirProductoSinImagen(${i})" title="Elegir para subirle la imagen" class="flex-shrink-0 text-gray-500 hover:text-blue-600 hover:bg-blue-50 w-7 h-7 rounded-md transition"><i class="fa-solid fa-arrow-up-from-bracket"></i></button>
    </li>`).join("");
}

async function copiarTexto(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch (err) {
    // Respaldo para navegadores que bloquean el portapapeles.
    const area = document.createElement("textarea");
    area.value = texto;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

async function copiarProductoSinImagen(i, boton) {
  const p = productosSinImagenActual[i];
  if (!p || !(await copiarTexto(p.producto))) return;
  boton.innerHTML = '<i class="fa-solid fa-check text-emerald-600"></i>';
  setTimeout(() => { boton.innerHTML = '<i class="fa-regular fa-copy"></i>'; }, 1200);
}

async function copiarListaSinImagen() {
  const texto = productosSinImagenActual.map(p => (p.id ? p.id + "\t" : "") + p.producto).join("\n");
  if (!texto || !(await copiarTexto(texto))) return;
  const boton = document.getElementById("btn-copiar-sin-imagen");
  boton.innerHTML = '<i class="fa-solid fa-check"></i> Copiada';
  setTimeout(() => { boton.innerHTML = '<i class="fa-regular fa-copy"></i> Copiar lista'; }, 1500);
}

function elegirProductoSinImagen(i) {
  const p = productosSinImagenActual[i];
  if (!p) return;
  document.getElementById("img-select-producto").value = p.producto;
  onCambioSelectorImagenProducto();
  document.getElementById("img-select-producto").scrollIntoView({ behavior: "smooth", block: "center" });
}

async function onSubirImagenProducto(event) {
  const archivo = event.target.files[0];
  event.target.value = "";
  if (!archivo) return;
  const nombre = document.getElementById("img-select-producto").value;
  if (!nombre) return;
  if (!dbNube) { await mostrarAlerta("Firebase no está configurado: no se puede sincronizar la imagen a todos los dispositivos.", "error"); return; }
  document.getElementById("status-imagen-producto").textContent = "Subiendo...";
  try {
    await subirImagenProducto(nombre, archivo);
    onCambioSelectorImagenProducto();
    document.getElementById("status-imagen-producto").textContent = "¡Imagen subida y sincronizada a todos los dispositivos!";
  } catch (err) {
    document.getElementById("status-imagen-producto").textContent = "";
    await mostrarAlerta("Error al subir la imagen: " + err.message, "error");
  }
}

async function onSubirImagenesMasivo(event) {
  const archivos = [...event.target.files];
  event.target.value = "";
  if (!archivos.length) return;
  if (!dbNube) { await mostrarAlerta("Firebase no está configurado: no se puede sincronizar las imágenes a todos los dispositivos.", "error"); return; }

  const statusEl = document.getElementById("status-imagen-masivo");
  statusEl.textContent = `Subiendo 0 de ${archivos.length}...`;
  try {
    // Sube de a poco (no todo en paralelo) para poder mostrar el progreso y
    // no saturar la conexión si son muchos archivos.
    // Archivo con nombre numérico (ej. "45.jpg", "045.png") -> producto con
    // ese ID de la maestra; si no, se intenta por nombre del producto.
    const porId = new Map(MAESTRO_PRODUCTOS.filter(p => p.id).map(p => [String(Number(p.id)), p]));
    const porSlug = new Map(MAESTRO_PRODUCTOS.map(p => [slugProducto(p.producto), p]));
    const emparejados = [];
    const sinCoincidencia = [];
    archivos.forEach(archivo => {
      const nombreSinExtension = archivo.name.replace(/\.[^.]+$/, "").trim();
      const producto = /^\d+$/.test(nombreSinExtension)
        ? porId.get(String(Number(nombreSinExtension)))
        : porSlug.get(slugProducto(nombreSinExtension));
      if (producto) emparejados.push({ archivo, producto });
      else sinCoincidencia.push(archivo.name);
    });

    for (let i = 0; i < emparejados.length; i++) {
      await subirImagenProductoSinActualizarIndice(emparejados[i].producto.producto, emparejados[i].archivo);
      statusEl.textContent = `Subiendo ${i + 1} de ${emparejados.length}...`;
    }
    if (emparejados.length) {
      await dbNube.collection("maestroMeta").doc("imagenesProductos").set({ slugs: [...IMAGENES_PRODUCTOS_INDICE] });
      guardarLocal('imagenesProductosIndice', JSON.stringify([...IMAGENES_PRODUCTOS_INDICE]));
    }

    onCambioSelectorImagenProducto();
    let resumen = `¡Listo! ${emparejados.length} imagen(es) subida(s) y sincronizada(s).`;
    if (sinCoincidencia.length) {
      resumen += ` ${sinCoincidencia.length} sin coincidencia en la maestra (revisa el nombre del archivo): ${sinCoincidencia.slice(0, 5).join(", ")}${sinCoincidencia.length > 5 ? "..." : ""}`;
    }
    statusEl.textContent = resumen;
  } catch (err) {
    statusEl.textContent = "";
    await mostrarAlerta("Error en la subida masiva: " + err.message, "error");
  }
}

async function onQuitarImagenProducto() {
  const nombre = document.getElementById("img-select-producto").value;
  if (!nombre) return;
  if (!dbNube) { await mostrarAlerta("Firebase no está configurado.", "error"); return; }
  const ok = await mostrarConfirmacion(`¿Quitar la imagen de "${nombre}" para todos los dispositivos?`, { variante: "peligro", textoConfirmar: "Sí, quitar" });
  if (!ok) return;
  await quitarImagenProducto(nombre);
  onCambioSelectorImagenProducto();
  document.getElementById("status-imagen-producto").textContent = "Imagen eliminada.";
}

/* ----- Panel de Administrador: orden de listados (drag & drop) ----- */
let ordenNivelActual = null; // {tipo:'categorias'} | {tipo:'sublineas', categoria} | {tipo:'productos', categoria, sublinea}
let ordenListaActual = [];

function poblarSelectorOrdenCategorias() {
  const sel = document.getElementById("orden-select-categoria");
  const cats = obtenerCategoriasOrdenadas();
  sel.innerHTML = `<option value="">-- Ordenar Categorías --</option>` + cats.map(c => `<option value="${c}">${c}</option>`).join("");
  document.getElementById("orden-contenedor-sublinea").classList.add("hidden");
  ordenNivelActual = { tipo: "categorias" };
  ordenListaActual = cats;
  renderOrdenListaActual();
}

function cambiarNivelOrdenCategoria() {
  const cat = document.getElementById("orden-select-categoria").value;
  const contenedorSub = document.getElementById("orden-contenedor-sublinea");
  if (!cat) {
    contenedorSub.classList.add("hidden");
    ordenNivelActual = { tipo: "categorias" };
    ordenListaActual = obtenerCategoriasOrdenadas();
  } else {
    contenedorSub.classList.remove("hidden");
    const subs = obtenerSublineasOrdenadas(cat);
    document.getElementById("orden-select-sublinea").innerHTML = `<option value="">-- Ordenar Sublíneas de "${cat}" --</option>` + subs.map(s => `<option value="${s}">${s}</option>`).join("");
    ordenNivelActual = { tipo: "sublineas", categoria: cat };
    ordenListaActual = subs;
  }
  renderOrdenListaActual();
}

function cambiarNivelOrdenSublinea() {
  const cat = document.getElementById("orden-select-categoria").value;
  const sub = document.getElementById("orden-select-sublinea").value;
  if (!sub) {
    ordenNivelActual = { tipo: "sublineas", categoria: cat };
    ordenListaActual = obtenerSublineasOrdenadas(cat);
  } else {
    ordenNivelActual = { tipo: "productos", categoria: cat, sublinea: sub };
    ordenListaActual = obtenerProductosOrdenados(cat, sub).map(p => p.producto);
  }
  renderOrdenListaActual();
}

function renderOrdenListaActual() {
  const ul = document.getElementById("orden-lista");
  ul.innerHTML = "";
  if (!ordenListaActual.length) {
    ul.innerHTML = `<li class="py-4 text-center text-xs text-gray-400 italic">Nada para ordenar en este nivel.</li>`;
    return;
  }
  let indiceArrastrado = null;
  ordenListaActual.forEach((nombre, idx) => {
    const li = document.createElement("li");
    li.draggable = true;
    li.className = "px-4 py-2.5 flex items-center justify-between bg-white hover:bg-blue-50 text-sm cursor-move transition";
    li.innerHTML = `<span class="flex items-center space-x-3"><i class="fa-solid fa-grip-lines text-gray-400"></i><span class="font-semibold text-gray-800">${nombre}</span></span><span class="text-[10px] text-gray-400 font-bold">#${idx + 1}</span>`;
    li.addEventListener("dragstart", () => { indiceArrastrado = idx; li.classList.add("opacity-40"); });
    li.addEventListener("dragend", () => li.classList.remove("opacity-40"));
    li.addEventListener("dragover", (e) => e.preventDefault());
    li.addEventListener("drop", (e) => {
      e.preventDefault();
      if (indiceArrastrado === null || indiceArrastrado === idx) return;
      const nuevo = [...ordenListaActual];
      const [movido] = nuevo.splice(indiceArrastrado, 1);
      nuevo.splice(idx, 0, movido);
      ordenListaActual = nuevo;
      renderOrdenListaActual();
    });
    ul.appendChild(li);
  });
}

async function guardarOrdenActual() {
  if (!ordenNivelActual) return;
  if (ordenNivelActual.tipo === "categorias") ORDEN_CATEGORIAS = ordenListaActual;
  else if (ordenNivelActual.tipo === "sublineas") ORDEN_SUBLINEAS[ordenNivelActual.categoria] = ordenListaActual;
  else ORDEN_PRODUCTOS[ordenNivelActual.categoria + "|" + ordenNivelActual.sublinea] = ordenListaActual;

  const sincronizado = await guardarOrdenEnNube();
  document.getElementById("status-orden").textContent = sincronizado
    ? "¡Orden guardado y sincronizado a todos los dispositivos!"
    : "Orden guardado (solo en este dispositivo; revisa la configuración de Firebase).";
}

/* ----- Vistas de toma de precio: activar/inactivar categorías, sublíneas y productos -----
   Se guarda solo lo INACTIVO (por nombre), así todo lo nuevo que llegue en
   una carga de maestra posterior aparece activo por defecto. */
let INACTIVOS_CAT = new Set();
let INACTIVOS_SUB = new Set(); // "categoria|sublinea"
let INACTIVOS_PROD = new Set(); // "id:45" (por ID de la maestra) o el nombre si el producto no tiene ID
const claveSub = (cat, sub) => cat + "|" + sub;

// Por ID primero, así renombrar un producto en la maestra no lo reactiva;
// el nombre queda como respaldo para productos sin ID (o marcados antes de existir el ID).
function claveProd(p) {
  return p.id ? "id:" + String(Number(p.id) || p.id) : p.producto;
}
function productoInactivo(p) {
  return INACTIVOS_PROD.has(claveProd(p)) || INACTIVOS_PROD.has(p.producto);
}

function productosParaToma(cat, sub) {
  if (INACTIVOS_CAT.has(cat) || INACTIVOS_SUB.has(claveSub(cat, sub))) return [];
  return obtenerProductosOrdenados(cat, sub).filter(p => !productoInactivo(p));
}
function sublineasParaToma(cat) {
  if (INACTIVOS_CAT.has(cat)) return [];
  return obtenerSublineasOrdenadas(cat).filter(s => productosParaToma(cat, s).length);
}
function categoriasParaToma() {
  return obtenerCategoriasOrdenadas().filter(c => sublineasParaToma(c).length);
}

function aplicarVistas(d) {
  INACTIVOS_CAT = new Set((d && d.categorias) || []);
  INACTIVOS_SUB = new Set((d && d.sublineas) || []);
  INACTIVOS_PROD = new Set((d && d.productos) || []);
}
function vistasComoObjeto() {
  return { categorias: [...INACTIVOS_CAT], sublineas: [...INACTIVOS_SUB], productos: [...INACTIVOS_PROD] };
}

async function cargarVistas() {
  aplicarVistas(JSON.parse(localStorage.getItem('vistasToma') || 'null'));
  if (!dbNube) return;
  try {
    const snap = await dbNube.collection("maestroMeta").doc("vistas").get();
    if (snap.exists) {
      aplicarVistas(snap.data());
      guardarLocal('vistasToma', JSON.stringify(vistasComoObjeto()));
    }
  } catch (err) {
    console.warn("[DataCheck] No se pudieron cargar las vistas desde la nube:", err.message);
  }
}

async function guardarVistasEnNube() {
  guardarLocal('vistasToma', JSON.stringify(vistasComoObjeto()));
  if (!dbNube) return false;
  try {
    await dbNube.collection("maestroMeta").doc("vistas").set({ ...vistasComoObjeto(), actualizadoEn: new Date().toISOString() });
    return true;
  } catch (err) {
    console.error("[DataCheck] No se pudieron sincronizar las vistas a la nube:", err);
    return false;
  }
}

/* Árbol del Administrador. Los nombres se referencian por índice (vistasRefs)
   en vez de meterlos en el onclick, para que comillas o símbolos en un
   nombre de producto no rompan el HTML. */
let vistasRefs = [];
let vistasExpandidas = new Set(); // "c:cat" / "s:cat|sub"

function escHtml(t) {
  return (t || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function switchVista(idx, encendido) {
  return `<button type="button" onclick="event.stopPropagation(); vistasToggle(${idx})" title="${encendido ? 'Activo: clic para inactivar' : 'Inactivo: clic para activar'}" class="relative inline-flex h-5 w-9 flex-shrink-0 rounded-full transition-colors ${encendido ? 'bg-blue-600' : 'bg-gray-300'}"><span class="absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all" style="left:${encendido ? '18px' : '2px'}"></span></button>`;
}

function renderVistas() {
  const cont = document.getElementById("vistas-arbol");
  if (!cont) return;
  const q = normTxt(document.getElementById("vistas-buscar").value);
  const coincide = (t) => normTxt(t).includes(q);
  vistasRefs = [];
  let html = "";
  let totalProductos = 0;
  let visiblesProductos = 0;

  obtenerCategoriasOrdenadas().forEach(cat => {
    const catOn = !INACTIVOS_CAT.has(cat);
    const catCoincide = !q || coincide(cat);
    let htmlSubs = "";
    let catTieneCoincidencia = catCoincide;
    let catTotal = 0, catVisibles = 0;

    obtenerSublineasOrdenadas(cat).forEach(sub => {
      const subOn = !INACTIVOS_SUB.has(claveSub(cat, sub));
      const subCoincide = catCoincide || coincide(sub);
      const productos = obtenerProductosOrdenados(cat, sub);
      const subVisibles = productos.filter(p => catOn && subOn && !productoInactivo(p)).length;
      catTotal += productos.length;
      catVisibles += subVisibles;

      const productosMostrar = subCoincide ? productos : productos.filter(p => coincide(p.producto) || coincide(p.marca) || (p.id && normTxt(p.id) === q));
      if (!subCoincide && !productosMostrar.length) return;
      catTieneCoincidencia = true;

      const subIdx = vistasRefs.push({ tipo: "sub", cat, sub }) - 1;
      const subExpandida = !!q || vistasExpandidas.has("s:" + claveSub(cat, sub));
      const subAtenuada = !catOn;
      htmlSubs += `<div onclick="vistasExpandir(${subIdx})" class="flex items-center justify-between gap-3 pl-8 pr-4 py-2 bg-gray-50/60 hover:bg-blue-50 cursor-pointer ${subAtenuada ? 'opacity-50' : ''}">
        <span class="flex items-center gap-2 min-w-0"><i class="fa-solid fa-chevron-${subExpandida ? 'down' : 'right'} text-gray-400 text-[10px] w-3"></i><i class="fa-solid fa-folder text-blue-500 text-xs"></i><span class="font-semibold text-sm text-gray-800 truncate ${subOn ? '' : 'line-through text-gray-400'}">${escHtml(sub)}</span><span class="text-[10px] text-gray-400 font-bold flex-shrink-0">${subVisibles}/${productos.length}</span></span>
        ${switchVista(subIdx, subOn)}
      </div>`;

      if (subExpandida) {
        productosMostrar.forEach(p => {
          const prodOn = !productoInactivo(p);
          const prodIdx = vistasRefs.push({ tipo: "prod", p }) - 1;
          const prodAtenuado = !catOn || !subOn;
          htmlSubs += `<div class="flex items-center justify-between gap-3 pl-14 pr-4 py-2 hover:bg-blue-50/50 ${prodAtenuado ? 'opacity-50' : ''}">
            <span class="min-w-0"><span class="block text-xs font-semibold text-gray-800 truncate ${prodOn ? '' : 'line-through text-gray-400'}">${p.id ? `<span class="text-gray-400 font-bold mr-1">#${escHtml(p.id)}</span>` : ""}${escHtml(p.producto)}</span><span class="block text-[10px] text-gray-500">${escHtml(p.marca)} · ${escHtml(p.size || "-")} · ${p.tipo === "SURA" ? '<span class="text-blue-600 font-bold">SURA</span>' : 'Competencia'}</span></span>
            ${switchVista(prodIdx, prodOn)}
          </div>`;
        });
      }
    });

    totalProductos += catTotal;
    visiblesProductos += catVisibles;
    if (!catTieneCoincidencia) return;

    const catIdx = vistasRefs.push({ tipo: "cat", cat }) - 1;
    const catExpandida = !!q || vistasExpandidas.has("c:" + cat);
    html += `<div onclick="vistasExpandir(${catIdx})" class="flex items-center justify-between gap-3 px-4 py-3 hover:bg-blue-50 cursor-pointer">
      <span class="flex items-center gap-2 min-w-0"><i class="fa-solid fa-chevron-${catExpandida ? 'down' : 'right'} text-gray-400 text-[10px] w-3"></i><i class="fa-solid fa-layer-group text-blue-600 text-sm"></i><span class="font-black text-sm text-gray-900 truncate ${catOn ? '' : 'line-through text-gray-400'}">${escHtml(cat)}</span><span class="text-[10px] text-gray-400 font-bold flex-shrink-0">${catVisibles}/${catTotal}</span></span>
      ${switchVista(catIdx, catOn)}
    </div>` + (catExpandida ? htmlSubs : "");
  });

  cont.innerHTML = html || `<div class="py-6 text-center text-xs text-gray-400 italic">${MAESTRO_PRODUCTOS.length ? "Sin resultados para la búsqueda." : "Carga primero la Maestra de Productos."}</div>`;
  document.getElementById("vistas-resumen").textContent = `${visiblesProductos} de ${totalProductos} productos visibles para la toma`;
}

function vistasExpandir(idx) {
  const r = vistasRefs[idx];
  if (!r) return;
  const clave = r.tipo === "cat" ? "c:" + r.cat : "s:" + claveSub(r.cat, r.sub);
  if (vistasExpandidas.has(clave)) vistasExpandidas.delete(clave); else vistasExpandidas.add(clave);
  renderVistas();
}

async function vistasToggle(idx) {
  const r = vistasRefs[idx];
  if (!r) return;
  const alternar = (set, clave) => { if (set.has(clave)) set.delete(clave); else set.add(clave); };
  if (r.tipo === "cat") alternar(INACTIVOS_CAT, r.cat);
  else if (r.tipo === "sub") alternar(INACTIVOS_SUB, claveSub(r.cat, r.sub));
  else if (productoInactivo(r.p)) { INACTIVOS_PROD.delete(claveProd(r.p)); INACTIVOS_PROD.delete(r.p.producto); }
  else INACTIVOS_PROD.add(claveProd(r.p));
  renderVistas();

  const status = document.getElementById("status-vistas");
  status.className = "text-xs font-bold text-gray-500";
  status.textContent = "Guardando...";
  const sincronizado = await guardarVistasEnNube();
  status.className = `text-xs font-bold ${sincronizado ? "text-emerald-600" : "text-amber-600"}`;
  status.textContent = sincronizado
    ? "Cambios guardados y sincronizados a todos los dispositivos."
    : "Guardado solo en este dispositivo (revisa la configuración de Firebase).";
}

/* ============================== 8. INICIALIZACIÓN ============================== */
window.onload = async function () {
  inicializarFirebase();
  await cargarMaestrosBase();
  await migrarAlmacenamientoGrande();
  MAESTRO_CATALOGO_SURA = (await idbGet("maestroCatalogoSura")) || [];
  // Si el catálogo no está en el dispositivo (p. ej. no cupo antes), se fuerza a bajarlo otra vez.
  if (!MAESTRO_CATALOGO_SURA.length) localStorage.removeItem("maestro_catalogoSura_version");
  try { await sincronizarMaestrosDesdeNube(); } catch (err) { console.warn("[DataCheck] No se pudieron sincronizar los maestros:", err.message); }
  await Promise.all([cargarOrdenListados(), cargarIndiceImagenesProductos(), cargarVistas()]);
  document.getElementById("fecha-captura").value = new Date().toISOString().split('T')[0];
  actualizarInfoAsesorDOM();
  poblarFiltrosVisualizador();
  sincronizarPendientes(); // sube en segundo plano lo que quedó pendiente de una sesión anterior sin señal
  window.addEventListener('online', sincronizarPendientes);
  // Chequeo de Anaquel: limpia visitas viejas ya sincronizadas y sube la cola pendiente.
  AnaquelModule.limpiarAntiguas();
  AnaquelModule.sincronizarCola({ silencioso: true });
  window.addEventListener('online', () => { AnaquelModule.pintarBarraSync(); AnaquelModule.sincronizarCola({ silencioso: true }); });
  window.addEventListener('offline', () => AnaquelModule.pintarBarraSync());

  // Restaura la sesión activa (si la hay) para que el usuario no tenga que
  // volver a loguearse en cada recarga; "Cerrar sesión" la borra.
  const sesion = JSON.parse(localStorage.getItem('sesionActiva') || 'null');
  if (sesion && sesion.tipo === 'ASESOR' && asesorInfo.codigo) sesionTipo = 'ASESOR';
  else if (sesion && sesion.tipo === 'ADMIN') sesionTipo = 'ADMIN';
  else if (sesion && sesion.tipo === 'ANALYTICS') sesionTipo = 'ANALYTICS';

  // Abre la pantalla del link (si tiene permiso); si no, la de inicio de su sesión.
  navegarDesdeHash();
  window.addEventListener('hashchange', navegarDesdeHash);
};
