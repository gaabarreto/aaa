---
title: "Propuesta funcional: Chequeo de Anaquel SURA"
subtitle: "Módulo para integrar en CIMA"
lang: es
---

# 1. Objetivo

Que el asesor de ventas registre, en cada visita al punto de venta, **qué productos SURA están en el anaquel, cuántas unidades hay y por qué falta lo que falta**, y que la gerencia vea esa información consolidada para actuar sobre los quiebres de inventario.

Hoy esta información no se mide de forma estructurada. Con el módulo se podrá responder:

- ¿Qué productos SURA faltan en el anaquel, en qué clientes y desde cuándo?
- ¿Por qué faltan: no hubo pedido, no se repuso o el exhibidor está vacío?
- ¿Se cumple la ejecución visual de cada marca (exhibidor y precio visible)?
- ¿Qué asesores están haciendo el chequeo?

Esta propuesta describe **qué debe hacer el módulo y cómo debe mostrarse**. La implementación técnica dentro de CIMA queda a cargo del equipo de CIMA. Existe un prototipo funcional (DataCheck.Vzla) que se puede usar como referencia visual y de comportamiento.

# 2. Alcance

**Incluye**

- Captura del chequeo de anaquel por cliente y fecha, desde el teléfono del asesor.
- Solo productos **SURA** (no se mide la competencia en este módulo).
- Funcionamiento **sin señal**, con envío automático al recuperar conexión.
- Lectura de **código de barras** con la cámara para ubicar el producto.
- Una **foto** general del anaquel por visita (opcional).
- Reportes de gestión (sección 8).

**No incluye**

- Toma de precios (es un proceso aparte, ya existente).
- Cronómetro o duración de la visita.
- Envío por WhatsApp o exportación desde el teléfono del asesor. La exportación a Excel es solo para gestión.

# 3. Usuarios

| Rol | Qué hace |
|---|---|
| **Asesor de ventas** | Hace el chequeo en el punto de venta. Solo ve sus propios clientes. |
| **Administrador** | Carga el catálogo de artículos y ve todos los reportes, incluida la cobertura por asesor. |
| **Gerencia / BI** | Consulta los reportes y exporta a Excel. No captura. |

# 4. Flujo del asesor

1. **Elige el modo de trabajo:** «Chequeo de Anaquel» (separado de la toma de precios).
2. **Elige el cliente** de su ruta. Se completan solos el código, el canal, la región, el estado y la ciudad.
3. **Ve la lista de sublíneas agrupadas por marca** (ADI › sus sublíneas, COVEX › sus sublíneas…), cada una con su avance.
4. **Abre una sublínea** y marca, producto por producto, la disponibilidad y las unidades.
5. En cada marca indica si hay **exhibidor** y si el **precio está visible**.
6. Opcionalmente toma **una foto** del anaquel.
7. **Cierra el chequeo.** Se envía de inmediato o, si no hay señal, queda en cola y se envía solo.

Durante todo el flujo, una franja en la parte superior indica en qué modo está el asesor («Estás en Chequeo de Anaquel»), con un botón para cambiar de modo.

![Selección de modo → cliente → sublíneas por marca → productos de una sublínea](flujo.png)

# 5. Cómo se muestra

## 5.1 Lista principal: sublíneas por marca

- Encabezado por **marca** (ADI, COVEX, DALAN…) con su avance total (p. ej. «5/93»).
- Debajo, sus **sublíneas** como filas, cada una con su cantidad de productos y su estado:
  - **Sin empezar** (ámbar), **«x de N»** (azul), **Completa ✓** (verde, la fila se resalta).
  - Las sublíneas completas bajan al final del grupo.
- Las sublíneas siguen el **orden interno** que define el administrador (el mismo de la toma de precios). Las que no tienen orden van al final, alfabéticas.
- Arriba: **buscador** (nombre, código SURA o código de barras) y botón de **escáner**.

## 5.2 Dentro de una sublínea

- Encabezado «MARCA › Sublínea» con su avance, una flecha para volver y «Quitar filtro».
- Bloque **Ejecución visual** de la marca: dos botones que se activan y desactivan, **Exhibidor presente** y **Precio visible**.
- Una **tarjeta por producto** (ver 5.3).

## 5.3 Tarjeta de producto

![Tarjeta de producto con «Poco» marcado automáticamente](tarjeta.png){ width=60% }

Cada tarjeta muestra:

- Marca, presentación y código SURA; nombre del producto.
- Semáforo de **disponibilidad**: **Hay** (verde) · **Poco** (ámbar) · **Agotado** (rojo).
- **Motivo**, solo si es Poco o Agotado: *Sin pedido* · *Falta reposición* · *Exhibidor vacío*.
- Contador **«Unidades en anaquel»** con botones − / + y opción de escribir el número.
- Referencia del bulto: «Bulto 12 uds · Poco: menos de 4».

## 5.4 Cierre de la visita

Al final de la pantalla:

- Estado: **Borrador local** o **Chequeo completado**.
- Indicador de envío: **En cola** o **Sincronizado**.
- Resumen: SKU revisados · agotados · total de unidades.
- Botones **Guardar borrador** y **Cerrar chequeo**.
- Arriba de la pantalla: estado de conexión, cantidad de chequeos en cola y botón **Sincronizar**.

# 6. Reglas de negocio

| # | Regla |
|---|---|
| R1 | Hay **un chequeo por cliente y por día**. Si el asesor vuelve a entrar el mismo día, continúa el mismo chequeo. |
| R2 | Los productos a revisar son los **artículos SURA activos** del catálogo (ver sección 9). Se excluyen los anulados y las categorías Material de empaque, POP y Producto a granel. |
| R3 | Un producto cuenta como **revisado** cuando tiene estado (Hay, Poco o Agotado). |
| R4 | Tocar de nuevo el estado marcado lo **desmarca**. |
| R5 | **Agotado** pone las unidades en 0 y bloquea el contador. |
| R6 | **Hay** borra el motivo. El motivo solo se pide en Poco y Agotado (es opcional). |
| R7 | Si el asesor escribe unidades sin marcar estado, el producto queda en **Hay**. |
| R8 | **Regla del 30% del bulto:** al contar unidades, si hay **menos del 30% de un bulto** (en unidades completas), se marca **Poco automáticamente**. Ejemplos: bulto de 12 → Poco con 1 a 3 unidades; bulto de 6 → Poco con 1; bulto de 48 → Poco hasta 14. Las unidades por bulto salen de la descripción del artículo («1X12», «1X4X12» = 48). |
| R9 | La regla R8 **no bloquea**: el asesor puede cambiar el estado a mano. La tarjeta muestra el aviso «Marcado Poco automáticamente… Puedes cambiarlo». Un **Poco o Agotado elegido a mano no lo cambia la regla**. Si el asesor vuelve a cambiar las unidades, la regla vuelve a proponer. |
| R10 | **Exhibidor presente** y **Precio visible** se registran **por marca** en cada visita. |
| R11 | Se permite **una foto** por visita, comprimida (máx. 800 px). |
| R12 | Para cerrar el chequeo debe haber **al menos un producto revisado**. |
| R13 | Un chequeo cerrado **se puede corregir** el mismo día; al corregirlo vuelve a la cola de envío. Nunca se borra desde el teléfono. |
| R14 | **Sin señal:** todo se guarda en el teléfono y se envía al recuperar conexión (o con el botón Sincronizar). |
| R15 | **Escáner:** se lee el **código de barras de la unidad** (CodBarraProducto, no el del bulto). Al leerlo, se abre la sublínea del producto y se resalta su tarjeta. Si el código es de la competencia o no existe en el catálogo, se avisa. |

# 7. Datos que genera

**Por visita** (una por cliente y día):

| Campo | Descripción |
|---|---|
| Identificador | Código de cliente + fecha |
| Cliente | Código y nombre |
| Ubicación | Canal, región, estado, ciudad |
| Fecha | Fecha de la visita |
| Asesor | Código de ruta del asesor |
| Estado | Borrador / Completado |
| Ejecución por marca | Para cada marca: exhibidor presente (sí/no), precio visible (sí/no) |
| Foto | Sí/No (la imagen se guarda aparte) |
| Fecha de actualización | Última modificación |

**Por producto revisado:**

| Campo | Descripción |
|---|---|
| Código SURA | Código del artículo |
| Producto, marca, categoría, línea | Del catálogo |
| Disponibilidad | Hay / Poco / Agotado |
| Poco automático | Sí, si lo marcó la regla del 30% |
| Motivo | Sin pedido / Falta reposición / Exhibidor vacío (opcional) |
| Unidades en anaquel | Número entero |

# 8. Reportes de gestión

Todos los reportes responden a los mismos **filtros**: región, estado, ciudad, canal, categoría, sublínea, marca, asesor y rango de fechas. Hay botones rápidos de período: Últimos 7 días, Últimos 30 días, Este mes, Mes pasado y Todo.

## 8.1 Indicadores

| Indicador | Cálculo |
|---|---|
| **% Disponibilidad (OSA)** | Productos en Hay o Poco ÷ productos revisados |
| **Quiebres** | Cantidad de productos en Agotado |
| **Prom. unidades / SKU** | Total de unidades ÷ productos revisados |
| **Visitas registradas** | Visitas con al menos un producto revisado |

Debajo de cada indicador se muestra la **variación frente al período anterior** de la misma duración (p. ej. 1–28 dic contra 3–30 nov). Verde es mejora y rojo es empeora.

## 8.2 Gráficos y tablas

1. **Disponibilidad vs quiebres por marca**: barras apiladas Hay / Poco / Agotado.
2. **Causas raíz**: distribución de los motivos.
3. **Disponibilidad por sublínea y marca**: tabla con el % disponible en color (verde ≥ 90%, ámbar 70–89%, rojo < 70%); las peores primero.
4. **Top 10 clientes con más quiebres**, con su motivo principal.
5. **Quiebres repetidos**: el mismo producto Agotado en el mismo cliente en **2 o más revisiones seguidas**, indicando si **sigue agotado** o ya fue repuesto.
6. **Ejecución visual por marca**: % de visitas con exhibidor presente y con precio visible.
7. **Cobertura del chequeo por asesor**: visitas por asesor y mes (solo Administrador).
8. **Fotos del anaquel**: lista de visitas con foto, que se abre al tocarla.
9. **Exportación a Excel**: una fila por producto revisado en cada visita.

![Reportes de Anaquel & Ejecución (datos de prueba)](bi1.png)

![Cobertura por asesor y fotos (datos de prueba)](bi2.png)

# 9. Datos que el módulo necesita de CIMA

| Dato | Uso |
|---|---|
| **Catálogo de artículos** (vista vwAcomArticulos): Codigo, Descripcion, Marca, Categoria, Linea, SubLinea, Color (presentación), CodBarraProducto, Estatus_Anulado | Lista de productos a revisar, agrupación por marca y línea, escáner y unidades por bulto |
| **Clientes** con su ruta, canal, región, estado y ciudad | Selección del cliente y filtros de reportes |
| **Asesores** (código de ruta y nombre) | Identificar quién hizo el chequeo; reporte de cobertura |
| **Orden interno de sublíneas** | Orden de la lista en pantalla |

Requisitos del dispositivo: cámara (escáner y foto) y almacenamiento local para trabajar sin señal.

# 10. Puntos a definir con el equipo de CIMA

1. **Frecuencia:** ¿el chequeo es obligatorio en cada visita o con una frecuencia definida (semanal, quincenal)?
2. **Unidades por bulto:** hoy se obtienen de la descripción («1X12»). Conviene que el catálogo de CIMA tenga un campo propio.
3. **Surtido por cliente:** hoy se muestran todos los artículos SURA activos a todos los clientes. Si CIMA tiene un surtido o portafolio por cliente o canal, el chequeo debería limitarse a él y el OSA sería más exacto.
4. **Umbral de Poco:** se propone el 30% del bulto. Puede ser configurable por categoría.
5. **Motivos:** se proponen tres. Confirmar si se agregan otros (p. ej. «Producto vencido», «Precio no coincide»).
6. **Correcciones:** se propone permitir correcciones solo el mismo día de la visita.
7. **Alertas:** evaluar avisos automáticos a supervisión cuando un producto tenga quiebres repetidos.
