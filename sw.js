// el sw no tiene <script>, asi carga las funciones de indexeddb
importScripts('./db-helper.js');

// al cambiar archivos se sube la version para que se instale el sw nuevo
const CACHE_STATIC_NAME = 'static-outbox-v3';
const STATIC_FILES = [
    './',
    './index.html',
    './styles.css',
    './db-helper.js',
    './app.js',
    './manifest.json',
    './icons/icon-192.png',
    './icons/icon-512.png'
];

const ENDPOINT = 'https://jsonplaceholder.typicode.com/posts';

self.addEventListener('install', (event) => {
    console.log('[SW] Instalando', CACHE_STATIC_NAME);
    event.waitUntil(
        caches.open(CACHE_STATIC_NAME)
            .then((cache) => cache.addAll(STATIC_FILES))
            // el sw nuevo se activa sin esperar a que se cierren las pestanas
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    console.log('[SW] Activado');
    event.waitUntil(
        caches.keys()
            .then((keys) => {
                return Promise.all(
                    keys.map((key) => {
                        if (key !== CACHE_STATIC_NAME) {
                            return caches.delete(key);
                        }
                    })
                );
            })
            // toma control de las pestanas abiertas sin recargar
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    // los POST y las peticiones a la api no pasan por la cache
    if (event.request.method !== 'GET' || !event.request.url.startsWith(self.location.origin)) {
        return;
    }

    event.respondWith(
        caches.match(event.request, { ignoreSearch: true })
            .then((respuestaCache) => {
                return respuestaCache || fetch(event.request);
            })
    );
});

// el sw no tiene dom (ni window ni document), por eso avisa a las pestanas con postMessage
function notificarClientesActualizacion() {
    return self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientes) => {
            clientes.forEach((cliente) => {
                cliente.postMessage({
                    tipo: 'OUTBOX_SINCRONIZADO',
                    timestamp: Date.now()
                });
            });
        });
}

// motor de sync del sw: lee pendientes de indexeddb, los reenvia, los marca sincronizados y avisa
// solo corre en navegadores con Background Sync (chrome/edge/android)
function sincronizarPendientesSW() {
    console.log('[SW-Sync] Revisando transacciones pendientes...');

    return obtenerTodosLosRegistros()
        .then((registros) => {
            const pendientes = registros.filter((item) => item.estado === 'pendiente');

            if (pendientes.length === 0) {
                console.log('[SW-Sync] Cola limpia');
                return;
            }

            const promesasDeEnvio = pendientes.map((item) => {
                return fetch(ENDPOINT, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        title: item.titulo,
                        body: item.descripcion
                    })
                })
                    .then((respuesta) => {
                        if (!respuesta.ok) {
                            throw new Error('Error HTTP ' + respuesta.status + ' al sincronizar ID ' + item.id);
                        }
                        return actualizarEstadoRegistro(item.id, 'sincronizado');
                    });
            });

            return Promise.all(promesasDeEnvio)
                .then(() => notificarClientesActualizacion());
        });
}

// el navegador lo dispara cuando vuelve la red, aunque la pestana este cerrada
self.addEventListener('sync', (event) => {
    console.log('[SW-Sync] Evento sync con etiqueta', event.tag);

    if (event.tag === 'sync-reportes') {
        // waitUntil evita que el navegador apague el sw antes de terminar
        event.waitUntil(
            sincronizarPendientesSW()
                .catch((error) => {
                    console.error('[SW-Sync] Fallo la sincronizacion, el navegador va a reintentar', error);
                    // si se relanza el navegador programa otro intento
                    throw error;
                })
        );
    }
});
