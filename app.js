const ENDPOINT = 'https://jsonplaceholder.typicode.com/posts';

const formulario = document.getElementById('form-incidencia');
const inputTitulo = document.getElementById('titulo');
const inputDescripcion = document.getElementById('descripcion');
const listaOutbox = document.getElementById('lista-outbox');
const btnPurgar = document.getElementById('btn-purgar');
const badgeRed = document.getElementById('badge-red');

if ('serviceWorker' in navigator) {
    // aviso del sw cuando termina de sincronizar en segundo plano
    navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data && event.data.tipo === 'OUTBOX_SINCRONIZADO') {
            console.log('[UI] Confirmacion recibida del Service Worker');
            renderizarColaOutbox();
        }
    });

    // ruta relativa: en github pages '/sw.js' buscaria en la raiz del dominio (404)
    navigator.serviceWorker.register('./sw.js')
        .then((registro) => {
            console.log('SW registrado con scope', registro.scope);
        })
        .catch((error) => {
            console.error('No se pudo registrar el SW', error);
        });
}

// cambia el badge a verde o rojo segun navigator.onLine
function actualizarIndicadorRed() {
    if (navigator.onLine) {
        badgeRed.textContent = 'En Linea';
        badgeRed.className = 'badge online';
    } else {
        badgeRed.textContent = 'Sin Conexion';
        badgeRed.className = 'badge offline';
    }
}

// convierte el numero de Date.now() a texto dd/mm hh:mm:ss
function formatearHora(fecha) {
    return new Date(fecha).toLocaleString('es-MX', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
}

// READ: pinta la bandeja con lo que hay en indexeddb (se llama al cargar la pagina)
function renderizarColaOutbox() {
    return obtenerTodosLosRegistros()
        .then((registros) => {
            listaOutbox.innerHTML = '';

            if (registros.length === 0) {
                const vacio = document.createElement('li');
                vacio.className = 'vacio';
                vacio.textContent = 'No hay reportes en la bandeja';
                listaOutbox.appendChild(vacio);
                return;
            }

            registros.forEach((registro) => {
                const li = document.createElement('li');

                // textContent y no innerHTML para que el texto del usuario no se ejecute como html
                const titulo = document.createElement('span');
                titulo.textContent = registro.titulo;

                const estado = document.createElement('span');
                estado.className = 'estado ' + registro.estado;
                estado.textContent = registro.estado;

                const hora = document.createElement('span');
                hora.className = 'hora';
                hora.textContent = formatearHora(registro.fechaSincronizacion || registro.fechaCreacion);

                li.appendChild(titulo);
                li.appendChild(estado);
                li.appendChild(hora);
                listaOutbox.appendChild(li);
            });
        })
        .catch((error) => {
            console.error('Error al leer la bandeja', error);
        });
}

// CREATE: primero se intenta enviar; si falla se guarda como pendiente
function procesarEnvioReporte(datosFormulario) {
    return fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(datosFormulario)
    })
        .then((respuesta) => {
            // fetch solo falla sin red; un 404 o 500 tambien se trata como error
            if (!respuesta.ok) throw new Error('Error HTTP del servidor');
            return respuesta.json();
        })
        .then(() => {
            return guardarRegistro({
                ...datosFormulario,
                estado: 'sincronizado',
                fechaCreacion: Date.now()
            });
        })
        // sin red: aqui empieza el patron outbox
        .catch(() => {
            console.warn('[Outbox] Sin conexion, se guarda como pendiente');

            return guardarRegistro({
                ...datosFormulario,
                estado: 'pendiente',
                fechaCreacion: Date.now()
            })
                .then(() => {
                    // si el navegador tiene background sync el sw se encarga del reenvio
                    // SyncManager existe en chrome/edge/android, no en safari ni firefox
                    if ('serviceWorker' in navigator && 'SyncManager' in window) {
                        // ready espera a que haya un sw activo; la etiqueta la escucha sw.js
                        return navigator.serviceWorker.ready
                            .then((registro) => {
                                console.log('[Outbox] Registrando sync-reportes');
                                return registro.sync.register('sync-reportes');
                            })
                            .catch((error) => {
                                // si no se pudo registrar queda el evento online como respaldo
                                console.warn('[Outbox] No se pudo registrar el sync', error);
                            });
                    }
                });
        })
        .then(() => {
            return renderizarColaOutbox();
        });
}

// respaldo para safari y firefox que no tienen SyncManager
// hace lo mismo que sincronizarPendientesSW pero desde la pagina (necesita la pestana abierta)
function sincronizarPendientesFallback() {
    console.log('[Outbox] Buscando registros pendientes...');

    return obtenerTodosLosRegistros()
        .then((registros) => {
            const pendientes = registros.filter((item) => item.estado === 'pendiente');

            if (pendientes.length === 0) {
                console.log('[Outbox] No hay pendientes');
                return;
            }

            // filter deja solo los pendientes y map convierte cada uno en una promesa de envio
            const promesasDeEnvio = pendientes.map((item) => {
                return fetch(ENDPOINT, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ title: item.titulo, body: item.descripcion })
                })
                    .then((res) => {
                        if (!res.ok) throw new Error('Falla al reintentar envio');
                        return actualizarEstadoRegistro(item.id, 'sincronizado');
                    });
            });

            // espera todos los envios en paralelo antes de repintar
            return Promise.all(promesasDeEnvio);
        })
        .then(() => {
            return renderizarColaOutbox();
        })
        .catch((error) => {
            console.error('[Outbox] Error al sincronizar', error);
        });
}

formulario.addEventListener('submit', (e) => {
    // evita que el formulario recargue la pagina
    e.preventDefault();

    const datos = {
        titulo: inputTitulo.value.trim(),
        descripcion: inputDescripcion.value.trim()
    };

    procesarEnvioReporte(datos)
        .then(() => {
            formulario.reset();
        })
        .catch((error) => {
            console.error('No se pudo procesar el reporte', error);
        });
});

// DELETE: solo se borran los sincronizados, los pendientes se quedan
btnPurgar.addEventListener('click', () => {
    obtenerTodosLosRegistros()
        .then((registros) => {
            const enviados = registros.filter((item) => item.estado === 'sincronizado');
            return Promise.all(enviados.map((item) => eliminarRegistro(item.id)));
        })
        .then(() => {
            return renderizarColaOutbox();
        })
        .catch((error) => {
            console.error('Error al purgar', error);
        });
});

window.addEventListener('online', () => {
    actualizarIndicadorRed();

    // en chrome ya lo hace el sw con el evento sync, si no se hacen envios duplicados
    if (!('SyncManager' in window)) {
        console.log('[Outbox] Sin SyncManager, se usa el evento online');
        sincronizarPendientesFallback();
    }
});

window.addEventListener('offline', actualizarIndicadorRed);

actualizarIndicadorRed();
renderizarColaOutbox();

// al abrir la app en safari/firefox se revisan los pendientes que quedaron de antes:
// el evento online solo se dispara si la red cambia con la pagina abierta,
// si la app abre ya con red nunca se dispara y los pendientes se quedarian atorados
// va aqui y no en el sw porque sin SyncManager no hay evento sync que despierte al sw
// (ademas window no existe en el sw). !SyncManager evita duplicados en chrome
if (!('SyncManager' in window) && navigator.onLine) {
    sincronizarPendientesFallback();
}
