import { db } from '../../supabase-client.js';
import { getUsuario, getPerfil } from '../../auth.js';
import { formatMoneda, formatFecha, mostrarNotificacion, confirmar, generarPaginacion, debounce } from '../../utils.js';
import { navegar } from '../../router.js';

// ============================================================
// MÓDULO DE VENTAS — TalabartApp
// ============================================================

/**
 * Etiquetas legibles para métodos de pago
 */
const METODO_PAGO_LABELS = {
    efectivo: '💵 Efectivo',
    transferencia: '🏦 Transferencia',
    tarjeta: '💳 Tarjeta',
    qr: '📱 QR'
};

/**
 * Iconos según categoría de producto (para fallback si no hay imagen)
 */
const CATEGORIA_ICONOS = {
    cinturones: '🥋',
    billeteras: '👛',
    bolsos: '👜',
    monturas: '🐴',
    calzado: '👞',
    accesorios: '🎒',
    default: '📦'
};

// ============================================================
// 1. LISTADO Y GESTIÓN DE VENTAS (ventas.html)
// ============================================================

/**
 * Inicializar vista de listado de ventas
 */
export async function init(queryParams) {
    // Estado local del listado
    let paginaActual = 1;
    const porPagina = 10;
    let totalVentas = 0;
    let ventasCargadas = [];

    // Referencias a elementos DOM
    const tbody = document.getElementById('ventas-tbody');
    const paginacionContenedor = document.getElementById('paginacion-contenedor');
    const filtroBuscar = document.getElementById('filtro-buscar');
    const filtroFechaDesde = document.getElementById('filtro-fecha-desde');
    const filtroFechaHasta = document.getElementById('filtro-fecha-hasta');
    const filtroMetodo = document.getElementById('filtro-metodo');
    const filtroEstado = document.getElementById('filtro-estado');
    const btnLimpiarFiltros = document.getElementById('btn-limpiar-filtros');

    // Referencias del Modal de Detalle
    const modalDetalle = document.getElementById('modal-detalle');
    const btnCerrarModal = document.getElementById('btn-cerrar-modal');
    const btnCerrarModalPie = document.getElementById('btn-cerrar-modal-pie');
    const btnImprimirComprobante = document.getElementById('btn-imprimir-comprobante');
    const btnDetalleGenerarQr = document.getElementById('btn-detalle-generar-qr');

    let ventaSeleccionada = null;

    /**
     * Cargar ventas desde Supabase con filtros y paginación
     */
    async function cargarVentas() {
        if (!tbody) return;

        tbody.innerHTML = `
            <tr>
                <td colspan="7">
                    <div class="loading-contenedor">
                        <div class="spinner"></div>
                        <p>Cargando ventas...</p>
                    </div>
                </td>
            </tr>
        `;

        try {
            // Construir consulta base
            let query = db
                .from('ventas')
                .select(`
                    id,
                    fecha,
                    total,
                    metodo_pago,
                    estado,
                    notas,
                    cliente_id,
                    vendedor_id,
                    clientes (id, nombre, telefono, email, direccion),
                    usuarios!vendedor_id (id, nombre)
                `, { count: 'exact' });

            // Filtro de método de pago
            const metodo = filtroMetodo?.value;
            if (metodo) {
                query = query.eq('metodo_pago', metodo);
            }

            // Filtro de estado
            const estado = filtroEstado?.value;
            if (estado) {
                query = query.eq('estado', estado);
            }

            // Filtro de rango de fechas
            const fechaDesde = filtroFechaDesde?.value;
            if (fechaDesde) {
                query = query.gte('fecha', `${fechaDesde}T00:00:00.000Z`);
            }

            const fechaHasta = filtroFechaHasta?.value;
            if (fechaHasta) {
                query = query.lte('fecha', `${fechaHasta}T23:59:59.999Z`);
            }

            // Filtro de búsqueda por cliente o ID
            const busqueda = filtroBuscar?.value?.trim();
            if (busqueda) {
                // Verificar si es un UUID completo
                const esUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(busqueda);
                if (esUuid) {
                    query = query.eq('id', busqueda);
                } else {
                    // Buscar clientes que coincidan con el término
                    const { data: clientesCoincidentes, error: errClientes } = await db
                        .from('clientes')
                        .select('id')
                        .ilike('nombre', `%${busqueda}%`);

                    if (!errClientes && clientesCoincidentes && clientesCoincidentes.length > 0) {
                        const clienteIds = clientesCoincidentes.map(c => c.id);
                        query = query.in('cliente_id', clienteIds);
                    } else {
                        // Si no hay clientes coincidentes, buscar en notas
                        query = query.ilike('notas', `%${busqueda}%`);
                    }
                }
            }

            // Ordenamiento por fecha descendente
            query = query.order('fecha', { ascending: false });

            // Paginación
            const desde = (paginaActual - 1) * porPagina;
            const hasta = desde + porPagina - 1;
            query = query.range(desde, hasta);

            const { data, error, count } = await query;

            if (error) throw error;

            ventasCargadas = data || [];
            totalVentas = count || 0;

            renderTablaVentas();
            renderPaginacion();

        } catch (error) {
            console.error('Error cargando ventas:', error);
            tbody.innerHTML = `
                <tr>
                    <td colspan="7">
                        <div class="empty-state">
                            <div class="empty-icono">⚠️</div>
                            <p class="text-error">Error al cargar las ventas: ${error.message}</p>
                            <button type="button" class="btn btn-secondary btn-sm" id="btn-reintentar-ventas">Reintentar</button>
                        </div>
                    </td>
                </tr>
            `;
            document.getElementById('btn-reintentar-ventas')?.addEventListener('click', cargarVentas);
        }
    }

    /**
     * Renderizar filas de la tabla de ventas
     */
    function renderTablaVentas() {
        if (!tbody) return;

        if (ventasCargadas.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7">
                        <div class="empty-state">
                            <div class="empty-icono">🛒</div>
                            <p>No se encontraron ventas con los filtros aplicados.</p>
                            <a href="#/nueva-venta" class="btn btn-primary btn-sm">➕ Registrar Nueva Venta</a>
                        </div>
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = ventasCargadas.map(venta => {
            const clienteNombre = venta.clientes?.nombre || 'Público General';
            const vendedorNombre = venta.usuarios?.nombre || 'Vendedor';
            const fechaStr = formatFecha(venta.fecha);
            const idCorto = venta.id.slice(0, 8).toUpperCase();
            const metodoLabel = METODO_PAGO_LABELS[venta.metodo_pago] || venta.metodo_pago;

            const esPendiente = venta.estado === 'pendiente';
            const esCancelada = venta.estado === 'cancelada';

            return `
                <tr data-venta-id="${venta.id}">
                    <td>
                        <strong style="font-family: var(--font-mono); color: var(--color-secondary);">#${idCorto}</strong>
                        <div style="font-size: 0.75rem; color: var(--color-text-muted);">${fechaStr}</div>
                    </td>
                    <td>
                        <div style="font-weight: 500;">${clienteNombre}</div>
                        ${venta.clientes?.telefono ? `<div style="font-size: 0.75rem; color: var(--color-text-muted);">📞 ${venta.clientes.telefono}</div>` : ''}
                    </td>
                    <td>${vendedorNombre}</td>
                    <td>
                        <span class="badge badge-${venta.metodo_pago}">
                            ${metodoLabel}
                        </span>
                    </td>
                    <td>
                        <strong style="font-size: 1rem; color: var(--color-text);">${formatMoneda(venta.total)}</strong>
                    </td>
                    <td>
                        <span class="badge badge-${venta.estado}">
                            ${venta.estado}
                        </span>
                    </td>
                    <td style="text-align: right;">
                        <div class="acciones-celda" style="justify-content: flex-end;">
                            <button type="button" class="btn btn-secondary btn-sm btn-ver-detalle" data-id="${venta.id}" title="Ver detalle de venta">
                                👁️ Detalle
                            </button>
                            ${!esCancelada ? `
                                <button type="button" class="btn btn-danger btn-sm btn-cancelar-venta" data-id="${venta.id}" title="Cancelar venta">
                                    ❌ Cancelar
                                </button>
                            ` : ''}
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        // Conectar eventos a los botones de acción
        tbody.querySelectorAll('.btn-ver-detalle').forEach(btn => {
            btn.addEventListener('click', () => abrirModalDetalle(btn.dataset.id));
        });

        tbody.querySelectorAll('.btn-cancelar-venta').forEach(btn => {
            btn.addEventListener('click', () => procesarCancelacionVenta(btn.dataset.id));
        });
    }

    /**
     * Renderizar controles de paginación
     */
    function renderPaginacion() {
        if (!paginacionContenedor) return;
        paginacionContenedor.innerHTML = '';

        const totalPaginas = Math.ceil(totalVentas / porPagina);
        if (totalPaginas <= 1) return;

        const elementoPaginacion = generarPaginacion(paginaActual, totalPaginas, (nuevaPagina) => {
            paginaActual = nuevaPagina;
            cargarVentas();
        });

        if (elementoPaginacion) {
            paginacionContenedor.appendChild(elementoPaginacion);
        }
    }

    /**
     * Imprimir comprobante de venta formateado en modo largo continuo (tipo tirilla/ticket POS)
     * para evitar cortes o desbordes en papel continuo o carta/A4
     */
    function imprimirComprobante() {
        const modalBody = document.querySelector('#modal-detalle .modal-body');
        if (!modalBody) {
            window.print();
            return;
        }

        const w = window.open('', '_blank');
        if (!w) {
            window.print();
            return;
        }

        const receipt = modalBody.cloneNode(true);
        receipt.querySelectorAll('.spinner').forEach(s => s.remove());

        w.document.open();
        w.document.write(`<!doctype html>
<html lang="es">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Factura de Venta - Talabartería El Rodeo</title>
    <style>
        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            color: #111;
            background: #f1f5f9;
            padding: 20px 10px;
            font-size: 13px;
            line-height: 1.4;
        }
        .acciones {
            max-width: 420px;
            margin: 0 auto 16px auto;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        .btn-print {
            background: #b87333;
            color: #fff;
            border: none;
            padding: 10px 20px;
            font-size: 14px;
            font-weight: 700;
            border-radius: 6px;
            cursor: pointer;
            box-shadow: 0 2px 8px rgba(184, 115, 51, 0.35);
        }
        .btn-print:hover {
            background: #9c5e26;
        }
        /* Contenedor vertical continuo (modo largo) */
        .factura-ticket {
            max-width: 420px;
            width: 100%;
            margin: 0 auto;
            background: #fff;
            padding: 24px 18px;
            border-radius: 8px;
            box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
        }
        .comprobante-encabezado-taller {
            text-align: center;
            border-bottom: 2px dashed #444;
            padding-bottom: 12px;
            margin-bottom: 14px;
        }
        .comprobante-encabezado-taller h2 {
            font-size: 1.25rem;
            font-weight: 800;
            margin: 4px 0;
            text-transform: uppercase;
            color: #111 !important;
            letter-spacing: 0.5px;
        }
        #detalle-folio-body {
            display: inline-block;
            margin-top: 6px;
            padding: 3px 10px;
            background: #f8fafc;
            border: 1px solid #cbd5e1;
            border-radius: 4px;
            font-family: monospace;
            font-weight: 700;
            font-size: 0.95rem;
            color: #b87333 !important;
        }
        /* Grid de información en formato lista vertical de clave-valor */
        .info-grid {
            display: flex !important;
            flex-direction: column !important;
            gap: 5px !important;
            padding: 8px 0 !important;
            border-bottom: 1px dashed #cbd5e1 !important;
            margin-bottom: 14px !important;
            background: transparent !important;
        }
        .info-item {
            display: flex !important;
            justify-content: space-between !important;
            align-items: baseline !important;
            font-size: 12px !important;
            padding: 3px 0 !important;
            border-bottom: 1px dotted #e2e8f0 !important;
        }
        .info-item:last-child {
            border-bottom: none !important;
        }
        .info-label {
            color: #555 !important;
            font-weight: 600 !important;
            text-transform: uppercase !important;
            font-size: 11px !important;
        }
        .info-valor {
            color: #000 !important;
            font-weight: 600 !important;
            text-align: right !important;
        }
        /* Tabla de productos en modo largo */
        .tabla-contenedor {
            width: 100% !important;
            margin-bottom: 14px !important;
            overflow: visible !important;
        }
        table {
            width: 100% !important;
            border-collapse: collapse !important;
            font-size: 12.5px !important;
        }
        th, td {
            padding: 7px 4px !important;
            border-bottom: 1px dashed #ddd !important;
            vertical-align: top !important;
        }
        th {
            border-top: 1px solid #333 !important;
            border-bottom: 2px solid #333 !important;
            background: #f8fafc !important;
            font-weight: 700 !important;
            text-transform: uppercase !important;
            font-size: 11px !important;
            color: #000 !important;
        }
        th:nth-child(2), td:nth-child(2) { text-align: center !important; }
        th:nth-child(3), td:nth-child(3) { text-align: right !important; }
        th:nth-child(4), td:nth-child(4) { text-align: right !important; font-weight: 700 !important; }
        
        /* Totales destacados */
        .totales-card {
            border-top: 2px dashed #333 !important;
            border-bottom: 2px dashed #333 !important;
            padding: 10px 0 !important;
            margin-top: 8px !important;
            margin-bottom: 14px !important;
            background: transparent !important;
        }
        .total-linea {
            display: flex !important;
            justify-content: space-between !important;
            padding: 3px 0 !important;
            font-size: 13.5px !important;
        }
        .total-destacado {
            font-size: 17px !important;
            font-weight: 800 !important;
            border-top: 1px solid #444 !important;
            padding-top: 8px !important;
            margin-top: 5px !important;
            color: #000 !important;
        }
        /* Pie de página de factura */
        .comprobante-pie-ticket {
            text-align: center !important;
            margin-top: 16px !important;
            padding-top: 12px !important;
            border-top: 1px dashed #666 !important;
            font-size: 11.5px !important;
            color: #555 !important;
            line-height: 1.4 !important;
        }
        .badge {
            display: inline-block !important;
            padding: 2px 6px !important;
            font-size: 11px !important;
            font-weight: bold !important;
            border-radius: 4px !important;
            text-transform: uppercase !important;
        }
        .badge-pagada { background: #dcfce7 !important; color: #166534 !important; }
        .badge-pendiente { background: #fef9c3 !important; color: #854d0e !important; }
        .badge-cancelada { background: #fee2e2 !important; color: #991b1b !important; }

        /* Reglas de impresión para que NUNCA salga mocha */
        @media print {
            @page {
                size: auto;
                margin: 4mm 6mm;
            }
            html, body {
                background: #fff !important;
                padding: 0 !important;
                margin: 0 !important;
                width: 100% !important;
                height: auto !important;
                overflow: visible !important;
            }
            .acciones {
                display: none !important;
            }
            .factura-ticket {
                max-width: 100% !important;
                width: 100% !important;
                padding: 0 !important;
                border: none !important;
                box-shadow: none !important;
                border-radius: 0 !important;
            }
            tr, .info-item, .total-linea, .comprobante-encabezado-taller, .totales-card, .comprobante-pie-ticket {
                page-break-inside: avoid !important;
                break-inside: avoid !important;
            }
        }
    </style>
</head>
<body>
    <div class="acciones">
        <span style="font-size:13px; color:#555; font-weight:600;">🧾 Vista de Impresión</span>
        <button class="btn-print" onclick="window.print()">🖨️ Imprimir Factura</button>
    </div>
    <main class="factura-ticket" id="factura"></main>
</body>
</html>`);
        w.document.close();
        w.document.getElementById('factura').appendChild(receipt);
        w.focus();
    }

    /**
     * Abrir modal con detalle de la venta e ítems
     */
    async function abrirModalDetalle(ventaId) {
        if (!modalDetalle) return;

        // Mostrar el modal de inmediato
        modalDetalle.classList.remove('hidden');

        const elFolio = document.getElementById('detalle-folio');
        if (elFolio) elFolio.textContent = `Folio: #${(ventaId || '').slice(0, 8).toUpperCase()}`;
        const elFolioBody = document.getElementById('detalle-folio-body');
        if (elFolioBody) elFolioBody.textContent = `Folio: #${(ventaId || '').slice(0, 8).toUpperCase()}`;

        const itemsTbody = document.getElementById('detalle-items-tbody');
        if (itemsTbody) {
            itemsTbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted"><span class="spinner" style="display:inline-block; vertical-align:middle; width:16px; height:16px; border-width:2px; margin-right:6px;"></span> Cargando datos del comprobante...</td></tr>`;
        }

        let venta = ventasCargadas.find(v => v.id === ventaId);

        // Si no está en la caché local (ej. venta recién creada), buscarla en la BD
        if (!venta) {
            try {
                const { data, error } = await db
                    .from('ventas')
                    .select(`
                        id,
                        fecha,
                        total,
                        metodo_pago,
                        estado,
                        notas,
                        cliente_id,
                        vendedor_id,
                        clientes (id, nombre, telefono, email, direccion),
                        usuarios!vendedor_id (id, nombre)
                    `)
                    .eq('id', ventaId)
                    .single();

                if (error || !data) {
                    console.error('No se encontró la venta:', ventaId, error);
                    if (itemsTbody) itemsTbody.innerHTML = `<tr><td colspan="4" class="text-error">No se encontró la información de la venta.</td></tr>`;
                    return;
                }
                venta = data;
            } catch (err) {
                console.error('Error buscando venta para detalle:', err);
                if (itemsTbody) itemsTbody.innerHTML = `<tr><td colspan="4" class="text-error">Error al buscar la venta: ${err.message}</td></tr>`;
                return;
            }
        }

        ventaSeleccionada = venta;

        // Llenar cabecera e información general de forma segura
        if (elFolio) elFolio.textContent = `Folio: #${(venta.id || '').slice(0, 8).toUpperCase()}`;
        const elFolioBody = document.getElementById('detalle-folio-body');
        if (elFolioBody) elFolioBody.textContent = `Folio: #${(venta.id || '').slice(0, 8).toUpperCase()}`;

        const elFecha = document.getElementById('detalle-fecha');
        if (elFecha) elFecha.textContent = formatFecha(venta.fecha);

        const elEstado = document.getElementById('detalle-estado');
        if (elEstado) elEstado.innerHTML = `<span class="badge badge-${venta.estado}">${venta.estado}</span>`;

        const elVendedor = document.getElementById('detalle-vendedor');
        if (elVendedor) elVendedor.textContent = venta.usuarios?.nombre || 'Administrador';

        const elMetodo = document.getElementById('detalle-metodo');
        if (elMetodo) elMetodo.innerHTML = `<span class="badge badge-${venta.metodo_pago}">${METODO_PAGO_LABELS[venta.metodo_pago] || venta.metodo_pago}</span>`;

        const cliente = venta.clientes;
        const elCliente = document.getElementById('detalle-cliente-nombre');
        if (elCliente) elCliente.textContent = cliente?.nombre || 'Público General';
        
        let contactoTexto = '—';
        if (cliente) {
            contactoTexto = [cliente.telefono, cliente.email, cliente.direccion].filter(Boolean).join(' • ') || 'Sin datos adicionales';
        }
        const elContacto = document.getElementById('detalle-cliente-contacto');
        if (elContacto) elContacto.textContent = contactoTexto;

        const elNotas = document.getElementById('detalle-notas');
        if (elNotas) elNotas.textContent = venta.notas || 'Ninguna observación';

        const elSubtotal = document.getElementById('detalle-subtotal');
        if (elSubtotal) elSubtotal.textContent = formatMoneda(venta.total || 0);

        const elTotal = document.getElementById('detalle-total');
        if (elTotal) elTotal.textContent = formatMoneda(venta.total || 0);

        try {
            const { data: items, error } = await db
                .from('detalle_ventas')
                .select(`
                    id,
                    cantidad,
                    precio_unit,
                    subtotal,
                    productos (id, nombre)
                `)
                .eq('venta_id', ventaId);

            if (error) throw error;

            if (itemsTbody) {
                if (!items || items.length === 0) {
                    itemsTbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted">No se registraron productos en esta venta.</td></tr>`;
                } else {
                    itemsTbody.innerHTML = items.map(item => `
                        <tr>
                            <td>
                                <strong>${item.productos?.nombre || 'Producto'}</strong>
                            </td>
                            <td style="text-align: center;">${item.cantidad}</td>
                            <td style="text-align: right;">${formatMoneda(item.precio_unit)}</td>
                            <td style="text-align: right; font-weight: 600;">${formatMoneda(item.subtotal || item.cantidad * item.precio_unit)}</td>
                        </tr>
                    `).join('');
                }
            }

            if (elSubtotal) elSubtotal.textContent = formatMoneda(venta.total);
            if (elTotal) elTotal.textContent = formatMoneda(venta.total);

        } catch (err) {
            console.error('Error cargando ítems de venta:', err);
            if (itemsTbody) {
                itemsTbody.innerHTML = `<tr><td colspan="4" class="text-error">Error al cargar productos: ${err.message}</td></tr>`;
            }
        }
    }

    /**
     * Cerrar modal de detalle
     */
    function cerrarModalDetalle() {
        if (!modalDetalle) return;
        modalDetalle.classList.add('hidden');
        ventaSeleccionada = null;
        if (window.location.hash.includes('factura=')) {
            history.replaceState(null, '', '#/ventas');
        }
    }

    /**
     * Generar o redirigir a Cobro QR si la venta está pendiente
     */
    async function gestionarQrVenta(ventaId) {
        try {
            // Verificar si ya existe un registro en cuentas_cobro
            const { data: cuentaExistente, error: errConsulta } = await db
                .from('cuentas_cobro')
                .select('id')
                .eq('venta_id', ventaId)
                .maybeSingle();

            if (errConsulta && errConsulta.code !== 'PGRST116') {
                console.warn('Consulta cuentas_cobro:', errConsulta);
            }

            if (!cuentaExistente) {
                // Obtener datos de la venta para registrar la cuenta de cobro
                const { data: venta, error: errVenta } = await db
                    .from('ventas')
                    .select('id, total')
                    .eq('id', ventaId)
                    .single();

                if (errVenta) throw errVenta;

                const qrPayload = JSON.stringify({
                    sistema: 'Talabartería El Rodeo',
                    venta_id: venta.id,
                    monto: venta.total,
                    fecha: new Date().toISOString()
                });

                const { error: errInsert } = await db
                    .from('cuentas_cobro')
                    .insert([{
                        venta_id: venta.id,
                        monto: venta.total,
                        estado: 'pendiente',
                        qr_data: qrPayload,
                        fecha_limite: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
                    }]);

                if (errInsert) throw errInsert;
            }

            // Redirigir al módulo de QR
            navegar(`/qr?venta=${ventaId}`);

        } catch (error) {
            console.error('Error gestionando QR de cobro:', error);
            mostrarNotificacion('Error al generar QR: ' + error.message, 'error');
        }
    }

    /**
     * Cancelar venta y restaurar stock en inventario
     */
    async function procesarCancelacionVenta(ventaId) {
        const venta = ventasCargadas.find(v => v.id === ventaId);
        if (!venta) return;

        if (venta.estado === 'cancelada') {
            mostrarNotificacion('Esta venta ya se encuentra cancelada', 'warning');
            return;
        }

        const confirmado = await confirmar(
            'Cancelar Venta',
            `¿Estás seguro de que deseas cancelar la venta #${ventaId.slice(0, 8).toUpperCase()}? Esta acción actualizará el estado a "cancelada" y devolverá las existencias al inventario.`
        );

        if (!confirmado) return;

        try {
            // 1. Obtener los ítems vendidos para reincorporar al stock
            const { data: items, error: errItems } = await db
                .from('detalle_ventas')
                .select('producto_id, cantidad')
                .eq('venta_id', ventaId);

            if (errItems) throw errItems;

            // 2. Restaurar stock en cada producto
            if (items && items.length > 0) {
                for (const item of items) {
                    const { data: prod } = await db
                        .from('productos')
                        .select('id, stock')
                        .eq('id', item.producto_id)
                        .single();

                    if (prod) {
                        const nuevoStock = prod.stock + item.cantidad;
                        await db
                            .from('productos')
                            .update({
                                stock: nuevoStock,
                                estado: nuevoStock > 0 ? 'disponible' : 'agotado'
                            })
                            .eq('id', item.producto_id);
                    }
                }
            }

            // 3. Actualizar estado de la venta
            const { error: errUpdateVenta } = await db
                .from('ventas')
                .update({ estado: 'cancelada' })
                .eq('id', ventaId);

            if (errUpdateVenta) throw errUpdateVenta;

            // 4. Si existe cuenta de cobro asociada, marcar como vencida o cancelada
            await db
                .from('cuentas_cobro')
                .update({ estado: 'vencida' })
                .eq('venta_id', ventaId);

            mostrarNotificacion('Venta cancelada exitosamente y stock restaurado', 'success');
            await cargarVentas();

        } catch (error) {
            console.error('Error al cancelar la venta:', error);
            mostrarNotificacion('No se pudo cancelar la venta: ' + error.message, 'error');
        }
    }

    // ============================================================
    // Eventos del Listado
    // ============================================================

    // Filtros con Debounce en búsqueda
    filtroBuscar?.addEventListener('input', debounce(() => {
        paginaActual = 1;
        cargarVentas();
    }, 350));

    filtroFechaDesde?.addEventListener('change', () => {
        paginaActual = 1;
        cargarVentas();
    });

    filtroFechaHasta?.addEventListener('change', () => {
        paginaActual = 1;
        cargarVentas();
    });

    filtroMetodo?.addEventListener('change', () => {
        paginaActual = 1;
        cargarVentas();
    });

    filtroEstado?.addEventListener('change', () => {
        paginaActual = 1;
        cargarVentas();
    });

    // Limpiar todos los filtros
    btnLimpiarFiltros?.addEventListener('click', () => {
        if (filtroBuscar) filtroBuscar.value = '';
        if (filtroFechaDesde) filtroFechaDesde.value = '';
        if (filtroFechaHasta) filtroFechaHasta.value = '';
        if (filtroMetodo) filtroMetodo.value = '';
        if (filtroEstado) filtroEstado.value = '';
        paginaActual = 1;
        cargarVentas();
    });

    // Eventos de cierre de modal
    btnCerrarModal?.addEventListener('click', cerrarModalDetalle);
    btnCerrarModalPie?.addEventListener('click', cerrarModalDetalle);

    modalDetalle?.addEventListener('click', (e) => {
        if (e.target === modalDetalle) cerrarModalDetalle();
    });

    // Imprimir comprobante de venta
    btnImprimirComprobante?.addEventListener('click', () => {
        imprimirComprobante();
    });

    // Tecla ESC para cerrar modal
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modalDetalle && !modalDetalle.classList.contains('hidden')) {
            cerrarModalDetalle();
        }
    });

    // Siempre limpiar sessionStorage primero para no dejar IDs viejos
    const facturaRaw = queryParams?.get('factura') || sessionStorage.getItem('ventaRecienCreada');
    sessionStorage.removeItem('ventaRecienCreada');

    // Validar que sea un UUID real antes de abrir modal
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const facturaId = facturaRaw && UUID_RE.test(facturaRaw) ? facturaRaw : null;

    // Carga de la lista de ventas PRIMERO (siempre visible)
    try {
        await cargarVentas();
    } catch (err) {
        console.error('Error cargando ventas:', err);
    }

    // Si venimos de completar una venta, abrir modal DESPUÉS de que cargue la tabla
    if (facturaId) {
        await abrirModalDetalle(facturaId);
    }
}


// ============================================================
// 2. PUNTO DE VENTA / NUEVA VENTA (nueva-venta.html)
// ============================================================

/**
 * Inicializar vista de Punto de Venta (POS)
 */
export async function initNuevaVenta() {
    // Estado local del POS
    let catalogoProductos = [];
    let categorias = [];
    let categoriaFiltro = '';
    let busquedaTexto = '';

    // Carrito: array de { producto: Object, cantidad: number }
    let carrito = [];
    let metodoPagoSeleccionado = 'efectivo';

    // Referencias DOM del catálogo
    const gridProductos = document.getElementById('pos-productos-grid');
    const inputBuscar = document.getElementById('pos-buscar-producto');
    const contenedorPills = document.getElementById('pos-categorias-pills');

    // Referencias DOM del carrito
    const clienteSelect = document.getElementById('pos-cliente-select');
    const btnAbrirClienteModal = document.getElementById('btn-abrir-cliente-modal');
    const carritoEmpty = document.getElementById('carrito-empty');
    const carritoItemsLista = document.getElementById('carrito-items-lista');
    const btnVaciarCarrito = document.getElementById('btn-vaciar-carrito');
    const posTotalItems = document.getElementById('pos-total-items');
    const posSubtotal = document.getElementById('pos-subtotal');
    const posTotal = document.getElementById('pos-total');
    const posNotas = document.getElementById('pos-notas');
    const metodosGrid = document.getElementById('metodos-pago-grid');
    const btnCompletarVenta = document.getElementById('btn-completar-venta');

    // Referencias DOM del modal nuevo cliente
    const modalNuevoCliente = document.getElementById('modal-nuevo-cliente');
    const formNuevoCliente = document.getElementById('form-nuevo-cliente');
    const btnCerrarClienteModal = document.getElementById('btn-cerrar-cliente-modal');
    const btnCancelarCliente = document.getElementById('btn-cancelar-cliente');

    /**
     * Cargar catálogo de productos en stock, categorías y clientes
     */
    async function cargarDatosIniciales() {
        try {
            // Identificar al vendedor logueado
            const perfil = getPerfil();
            const usuario = getUsuario();
            const badgeVendedor = document.getElementById('pos-vendedor-badge');
            if (badgeVendedor) {
                const nombreVendedor = perfil?.nombre || usuario?.email || 'Vendedor';
                badgeVendedor.textContent = `👤 Vendedor: ${nombreVendedor}`;
            }

            // 1. Cargar productos disponibles (stock > 0)
            const { data: prods, error: errProds } = await db
                .from('productos')
                .select(`
                    id,
                    nombre,
                    categoria_id,
                    descripcion,
                    precio,
                    stock,
                    estado,
                    imagen_url,
                    categorias (id, nombre)
                `)
                .gt('stock', 0)
                .order('nombre');

            if (errProds) throw errProds;
            catalogoProductos = prods || [];

            // 2. Cargar categorías activas
            const { data: cats, error: errCats } = await db
                .from('categorias')
                .select('id, nombre')
                .order('nombre');

            if (!errCats && cats) {
                categorias = cats;
                renderCategoriasPills();
            }

            // 3. Cargar listado de clientes
            await cargarClientesSelect();

            // 4. Renderizar catálogo de productos
            renderCatalogo();

        } catch (error) {
            console.error('Error inicializando POS:', error);
            if (gridProductos) {
                gridProductos.innerHTML = `
                    <div class="empty-state" style="grid-column: 1 / -1;">
                        <div class="empty-icono">⚠️</div>
                        <p class="text-error">Error al cargar productos: ${error.message}</p>
                    </div>
                `;
            }
        }
    }

    /**
     * Cargar y poblar clientes en el select
     */
    async function cargarClientesSelect(clienteSeleccionarId = null) {
        if (!clienteSelect) return;

        try {
            const { data: clientes, error } = await db
                .from('clientes')
                .select('id, nombre, telefono, email')
                .order('nombre');

            if (error) throw error;

            clienteSelect.innerHTML = `<option value="">👤 Público General (Sin registrar)</option>`;

            (clientes || []).forEach(cli => {
                const opt = document.createElement('option');
                opt.value = cli.id;
                opt.textContent = `${cli.nombre}${cli.telefono ? ` (${cli.telefono})` : ''}`;
                if (clienteSeleccionarId && cli.id === clienteSeleccionarId) {
                    opt.selected = true;
                }
                clienteSelect.appendChild(opt);
            });
        } catch (err) {
            console.error('Error cargando clientes:', err);
        }
    }

    /**
     * Renderizar píldoras de categorías
     */
    function renderCategoriasPills() {
        if (!contenedorPills) return;

        contenedorPills.innerHTML = `
            <button type="button" class="categoria-pill ${categoriaFiltro === '' ? 'active' : ''}" data-cat-id="">
                Todas
            </button>
        ` + categorias.map(cat => `
            <button type="button" class="categoria-pill ${categoriaFiltro === cat.id ? 'active' : ''}" data-cat-id="${cat.id}">
                ${cat.nombre}
            </button>
        `).join('');

        contenedorPills.querySelectorAll('.categoria-pill').forEach(pill => {
            pill.addEventListener('click', () => {
                contenedorPills.querySelectorAll('.categoria-pill').forEach(p => p.classList.remove('active'));
                pill.classList.add('active');
                categoriaFiltro = pill.dataset.catId || '';
                renderCatalogo();
            });
        });
    }

    /**
     * Obtener icono visual para un producto
     */
    function getIconoProducto(nombreCat = '') {
        const catKey = (nombreCat || '').toLowerCase();
        for (const [key, icon] of Object.entries(CATEGORIA_ICONOS)) {
            if (catKey.includes(key)) return icon;
        }
        return CATEGORIA_ICONOS.default;
    }

    /**
     * Renderizar tarjetas de productos en el catálogo
     */
    function renderCatalogo() {
        if (!gridProductos) return;

        // Filtrar por categoría y texto de búsqueda
        const productosFiltrados = catalogoProductos.filter(prod => {
            const coincideCat = !categoriaFiltro || prod.categoria_id === categoriaFiltro;
            const coincideTexto = !busquedaTexto ||
                prod.nombre.toLowerCase().includes(busquedaTexto) ||
                (prod.descripcion && prod.descripcion.toLowerCase().includes(busquedaTexto));
            return coincideCat && coincideTexto;
        });

        if (productosFiltrados.length === 0) {
            gridProductos.innerHTML = `
                <div class="empty-state" style="grid-column: 1 / -1; padding: var(--space-xl) 0;">
                    <div class="empty-icono">🔍</div>
                    <p>No se encontraron productos disponibles con estos criterios.</p>
                </div>
            `;
            return;
        }

        gridProductos.innerHTML = productosFiltrados.map(prod => {
            const itemEnCarrito = carrito.find(i => i.producto.id === prod.id);
            const cantidadEnCarrito = itemEnCarrito ? itemEnCarrito.cantidad : 0;
            const stockDisponible = prod.stock - cantidadEnCarrito;
            const sinStock = stockDisponible <= 0;
            const categoriaNombre = prod.categorias?.nombre || 'General';
            const icono = getIconoProducto(categoriaNombre);

            return `
                <div class="producto-card" data-producto-id="${prod.id}">
                    ${cantidadEnCarrito > 0 ? `
                        <div class="producto-card-badge-cart" title="Cantidad en el carrito">
                            ${cantidadEnCarrito} en orden
                        </div>
                    ` : ''}

                    <div class="producto-card-img">
                        ${prod.imagen_url ? `
                            <img src="${prod.imagen_url}" alt="${prod.nombre}" onerror="this.parentElement.innerHTML='${icono}'">
                        ` : icono}
                    </div>

                    <div class="producto-card-info">
                        <div class="producto-card-categoria">${categoriaNombre}</div>
                        <div class="producto-card-nombre" title="${prod.nombre}">${prod.nombre}</div>
                        <div class="producto-card-precio">${formatMoneda(prod.precio)}</div>
                        <div class="producto-card-stock ${stockDisponible <= 3 ? 'stock-bajo' : ''}">
                            📦 ${stockDisponible} ${stockDisponible === 1 ? 'disponible' : 'disponibles'}
                        </div>
                    </div>

                    <button type="button" class="btn btn-sm btn-primary btn-agregar"
                            data-producto-id="${prod.id}"
                            ${sinStock ? 'disabled' : ''}>
                        ${sinStock ? 'Sin más stock' : '➕ Agregar'}
                    </button>
                </div>
            `;
        }).join('');

        // Eventos en botones de agregar producto
        gridProductos.querySelectorAll('.btn-agregar').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                agregarAlCarrito(btn.dataset.productoId);
            });
        });

        // Hacer clic en toda la tarjeta para agregar
        gridProductos.querySelectorAll('.producto-card').forEach(card => {
            card.addEventListener('click', (e) => {
                if (e.target.tagName === 'BUTTON') return;
                const prodId = card.dataset.productoId;
                agregarAlCarrito(prodId);
            });
        });
    }

    /**
     * Agregar un producto al carrito o incrementar su cantidad
     */
    function agregarAlCarrito(productoId) {
        const prod = catalogoProductos.find(p => p.id === productoId);
        if (!prod) return;

        const itemExistente = carrito.find(i => i.producto.id === productoId);

        if (itemExistente) {
            if (itemExistente.cantidad < prod.stock) {
                itemExistente.cantidad++;
            } else {
                mostrarNotificacion(`No hay más stock disponible para ${prod.nombre} (máx: ${prod.stock})`, 'warning');
                return;
            }
        } else {
            carrito.push({
                producto: prod,
                cantidad: 1
            });
        }

        renderCarrito();
        renderCatalogo();
    }

    /**
     * Modificar la cantidad de un ítem en el carrito
     */
    function actualizarCantidad(productoId, nuevaCantidad) {
        const item = carrito.find(i => i.producto.id === productoId);
        if (!item) return;

        let cant = parseInt(nuevaCantidad, 10);

        if (isNaN(cant) || cant <= 0) {
            eliminarDelCarrito(productoId);
            return;
        }

        if (cant > item.producto.stock) {
            cant = item.producto.stock;
            mostrarNotificacion(`El stock máximo disponible es de ${item.producto.stock} unidades`, 'warning');
        }

        item.cantidad = cant;
        renderCarrito();
        renderCatalogo();
    }

    /**
     * Quitar un ítem del carrito
     */
    function eliminarDelCarrito(productoId) {
        carrito = carrito.filter(i => i.producto.id !== productoId);
        renderCarrito();
        renderCatalogo();
    }

    /**
     * Vaciar todos los ítems del carrito
     */
    function vaciarCarrito() {
        if (carrito.length === 0) return;
        carrito = [];
        renderCarrito();
        renderCatalogo();
    }

    /**
     * Renderizar el listado de productos en el resumen del carrito y totales
     */
    function renderCarrito() {
        if (!carritoItemsLista || !carritoEmpty) return;

        if (carrito.length === 0) {
            carritoEmpty.style.display = 'block';
            carritoItemsLista.innerHTML = '';
            if (posTotalItems) posTotalItems.textContent = '0 uds';
            if (posSubtotal) posSubtotal.textContent = '$0';
            if (posTotal) posTotal.textContent = '$0';
            if (btnCompletarVenta) btnCompletarVenta.disabled = true;
            return;
        }

        carritoEmpty.style.display = 'none';

        carritoItemsLista.innerHTML = carrito.map(item => {
            const subtotalItem = item.cantidad * item.producto.precio;
            const alMaximo = item.cantidad >= item.producto.stock;

            return `
                <div class="carrito-item-row" data-id="${item.producto.id}">
                    <div class="carrito-item-info">
                        <div class="carrito-item-titulo" title="${item.producto.nombre}">${item.producto.nombre}</div>
                        <div class="carrito-item-precio-unit">${formatMoneda(item.producto.precio)} c/u</div>
                    </div>

                    <div class="carrito-item-controles">
                        <button type="button" class="btn-qty btn-restar-qty" data-id="${item.producto.id}" title="Disminuir">-</button>
                        <input type="number" class="input-qty input-cambiar-qty"
                               data-id="${item.producto.id}"
                               value="${item.cantidad}"
                               min="1"
                               max="${item.producto.stock}">
                        <button type="button" class="btn-qty btn-sumar-qty" data-id="${item.producto.id}" ${alMaximo ? 'disabled' : ''} title="Aumentar">+</button>
                    </div>

                    <div class="carrito-item-subtotal">${formatMoneda(subtotalItem)}</div>

                    <button type="button" class="btn-quitar btn-eliminar-item" data-id="${item.producto.id}" title="Quitar de la orden">
                        🗑️
                    </button>
                </div>
            `;
        }).join('');

        // Calcular totales
        const totalUds = carrito.reduce((acc, i) => acc + i.cantidad, 0);
        const montoTotal = carrito.reduce((acc, i) => acc + (i.cantidad * i.producto.precio), 0);

        if (posTotalItems) posTotalItems.textContent = `${totalUds} uds`;
        if (posSubtotal) posSubtotal.textContent = formatMoneda(montoTotal);
        if (posTotal) posTotal.textContent = formatMoneda(montoTotal);
        if (btnCompletarVenta) btnCompletarVenta.disabled = false;

        // Conectar eventos del carrito
        carritoItemsLista.querySelectorAll('.btn-restar-qty').forEach(btn => {
            btn.addEventListener('click', () => {
                const item = carrito.find(i => i.producto.id === btn.dataset.id);
                if (item) actualizarCantidad(item.producto.id, item.cantidad - 1);
            });
        });

        carritoItemsLista.querySelectorAll('.btn-sumar-qty').forEach(btn => {
            btn.addEventListener('click', () => {
                const item = carrito.find(i => i.producto.id === btn.dataset.id);
                if (item) actualizarCantidad(item.producto.id, item.cantidad + 1);
            });
        });

        carritoItemsLista.querySelectorAll('.input-cambiar-qty').forEach(input => {
            input.addEventListener('change', () => {
                actualizarCantidad(input.dataset.id, input.value);
            });
        });

        carritoItemsLista.querySelectorAll('.btn-eliminar-item').forEach(btn => {
            btn.addEventListener('click', () => {
                eliminarDelCarrito(btn.dataset.id);
            });
        });
    }

    /**
     * Flujo de Checkout: registrar la venta completa
     */
    async function procesarCompletarVenta() {
        if (carrito.length === 0) {
            mostrarNotificacion('El carrito de compras está vacío', 'warning');
            return;
        }

        const usuario = getUsuario();
        if (!usuario) {
            mostrarNotificacion('Debes iniciar sesión para registrar ventas', 'error');
            navegar('/login');
            return;
        }

        const clienteId = clienteSelect?.value || null;
        const metodoPago = metodoPagoSeleccionado;
        const notas = posNotas?.value?.trim() || null;

        const estadoVenta = 'pagada';

        // Bloquear botón durante el procesamiento
        if (btnCompletarVenta) {
            btnCompletarVenta.disabled = true;
            btnCompletarVenta.innerHTML = `<span class="spinner"></span> Registrando venta...`;
        }

        try {
            // ============================================================
            // 1. Insertar cabecera de venta en 'ventas'
            // ============================================================
            const { data: nuevaVenta, error: errVenta } = await db
                .from('ventas')
                .insert([{
                    cliente_id: clienteId,
                    vendedor_id: usuario.id,
                    metodo_pago: metodoPago,
                    estado: estadoVenta,
                    notas: notas
                }])
                .select()
                .single();

            if (errVenta) throw errVenta;

            // ============================================================
            // 2. Insertar los ítems en 'detalle_ventas'
            // Nota: Los triggers en PostgreSQL 'trg_descontar_stock' y
            // 'trg_recalcular_total' descontarán el stock y calcularán el total automáticamente.
            // ============================================================
            const detalles = carrito.map(item => ({
                venta_id: nuevaVenta.id,
                producto_id: item.producto.id,
                cantidad: item.cantidad,
                precio_unit: item.producto.precio
            }));

            const { error: errDetalles } = await db
                .from('detalle_ventas')
                .insert(detalles);

            if (errDetalles) {
                // Si falla el detalle (por ejemplo por concurrencia de stock), cancelar la venta creada
                await db.from('ventas').update({ estado: 'cancelada' }).eq('id', nuevaVenta.id);
                throw errDetalles;
            }

            // ============================================================
            // 3. Re-leer la venta con total calculado por triggers
            // ============================================================
            const { data: ventaFinal, error: errFinal } = await db
                .from('ventas')
                .select(`
                    id,
                    fecha,
                    total,
                    metodo_pago,
                    estado,
                    notas,
                    cliente_id,
                    vendedor_id,
                    clientes (id, nombre, telefono, email, direccion),
                    usuarios!vendedor_id (id, nombre)
                `)
                .eq('id', nuevaVenta.id)
                .single();

            if (errFinal) {
                console.warn('No se pudo recargar la venta para la factura:', errFinal);
            }

            // ============================================================
            // 4. Notificar y redirigir a #/ventas mostrando la factura
            // ============================================================
            mostrarNotificacion('¡Venta completada con éxito!', 'success');

            // Guardar ID en sessionStorage como respaldo
            sessionStorage.setItem('ventaRecienCreada', nuevaVenta.id);

            // Navegar al historial con el parámetro factura para que
            // se abra automáticamente el modal/comprobante de la venta.
            navegar(`/ventas?factura=${nuevaVenta.id}`);

        } catch (error) {
            console.error('Error procesando venta:', error);
            mostrarNotificacion('Error al procesar la venta: ' + error.message, 'error');
            if (btnCompletarVenta) {
                btnCompletarVenta.disabled = false;
                btnCompletarVenta.innerHTML = `✅ Completar Venta`;
            }
        }
    }

    // ============================================================
    // Modal de Creación Rápida de Cliente
    // ============================================================

    function abrirModalCliente() {
        if (!modalNuevoCliente) return;
        formNuevoCliente?.reset();
        modalNuevoCliente.classList.remove('hidden');
        document.getElementById('cliente-nombre')?.focus();
    }

    function cerrarModalCliente() {
        if (!modalNuevoCliente) return;
        modalNuevoCliente.classList.add('hidden');
        formNuevoCliente?.reset();
    }

    btnAbrirClienteModal?.addEventListener('click', abrirModalCliente);
    btnCerrarClienteModal?.addEventListener('click', cerrarModalCliente);
    btnCancelarCliente?.addEventListener('click', cerrarModalCliente);

    modalNuevoCliente?.addEventListener('click', (e) => {
        if (e.target === modalNuevoCliente) cerrarModalCliente();
    });

    formNuevoCliente?.addEventListener('submit', async (e) => {
        e.preventDefault();

        const nombre = document.getElementById('cliente-nombre')?.value?.trim();
        const telefono = document.getElementById('cliente-telefono')?.value?.trim() || null;
        const email = document.getElementById('cliente-email')?.value?.trim() || null;
        const direccion = document.getElementById('cliente-direccion')?.value?.trim() || null;
        const notas = document.getElementById('cliente-notas')?.value?.trim() || null;

        if (!nombre) {
            mostrarNotificacion('El nombre del cliente es obligatorio', 'warning');
            return;
        }

        const btnGuardar = document.getElementById('btn-guardar-cliente');
        if (btnGuardar) {
            btnGuardar.disabled = true;
            btnGuardar.textContent = 'Guardando...';
        }

        try {
            const { data: nuevoCliente, error } = await db
                .from('clientes')
                .insert([{ nombre, telefono, email, direccion, notas }])
                .select()
                .single();

            if (error) throw error;

            mostrarNotificacion(`Cliente "${nuevoCliente.nombre}" registrado exitosamente`, 'success');
            cerrarModalCliente();

            // Recargar selector de clientes y seleccionar al nuevo cliente
            await cargarClientesSelect(nuevoCliente.id);

        } catch (err) {
            console.error('Error al registrar cliente:', err);
            mostrarNotificacion('Error al guardar cliente: ' + err.message, 'error');
        } finally {
            if (btnGuardar) {
                btnGuardar.disabled = false;
                btnGuardar.textContent = 'Guardar Cliente';
            }
        }
    });

    // ============================================================
    // Eventos del POS
    // ============================================================

    // Búsqueda en catálogo con debounce
    inputBuscar?.addEventListener('input', debounce((e) => {
        busquedaTexto = (e.target.value || '').trim().toLowerCase();
        renderCatalogo();
    }, 250));

    // Selector de métodos de pago
    metodosGrid?.querySelectorAll('.metodo-pago-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            metodosGrid.querySelectorAll('.metodo-pago-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            metodoPagoSeleccionado = btn.dataset.metodo || 'efectivo';
        });
    });

    // Vaciar carrito
    btnVaciarCarrito?.addEventListener('click', async () => {
        if (carrito.length === 0) return;
        const confirmado = await confirmar('Vaciar Carrito', '¿Deseas quitar todos los productos del carrito?');
        if (confirmado) vaciarCarrito();
    });

    // Completar venta
    btnCompletarVenta?.addEventListener('click', procesarCompletarVenta);

    // Carga inicial
    await cargarDatosIniciales();
}
