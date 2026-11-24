// indexeddb y no localStorage: guarda objetos, es asincrono y el sw tambien lo puede leer
const DB_NAME = 'pwa-outbox-db';
const DB_VERSION = 1;
const STORE_NAME = 'transacciones_pendientes';

// indexeddb trabaja con eventos (onsuccess/onerror), aqui se envuelven en promesas
function abrirDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        // solo corre cuando la bd es nueva o sube de version
        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                // unico lugar donde se pueden crear stores; id automatico 1, 2, 3...
                db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
            }
        };

        request.onsuccess = (event) => resolve(event.target.result);
        request.onerror = (event) => reject(event.target.error);
    });
}

// CREATE: inserta un registro nuevo y regresa su id
function guardarRegistro(datos) {
    return abrirDB().then((db) => {
        // sin este return la promesa terminaria antes de guardar
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_NAME], 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const req = store.add(datos);
            let idGenerado;

            // aqui ya hay id pero el dato todavia no esta garantizado en disco
            req.onsuccess = (event) => {
                idGenerado = event.target.result;
            };

            // se resuelve hasta que la transaccion termina de escribir
            tx.oncomplete = () => resolve(idGenerado);
            tx.onerror = (event) => reject(event.target.error);
        });
    });
}

// READ: readonly porque solo se consulta
function obtenerTodosLosRegistros() {
    return abrirDB().then((db) => {
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_NAME], 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const req = store.getAll();

            req.onsuccess = (event) => resolve(event.target.result);
            req.onerror = (event) => reject(event.target.error);
        });
    });
}

// UPDATE: get y put en la misma transaccion readwrite para que nadie lo cambie a la mitad
function actualizarEstadoRegistro(id, nuevoEstado) {
    return abrirDB().then((db) => {
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_NAME], 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const reqGet = store.get(id);

            reqGet.onsuccess = (event) => {
                const registro = event.target.result;
                if (!registro) {
                    reject(new Error('No se encontro el registro con ID ' + id));
                    return;
                }
                registro.estado = nuevoEstado;
                registro.fechaSincronizacion = Date.now();
                store.put(registro);
            };

            tx.oncomplete = () => resolve(true);
            tx.onerror = (event) => reject(event.target.error);
        });
    });
}

// DELETE: borra un registro por su id (lo usa el boton purgar)
function eliminarRegistro(id) {
    return abrirDB().then((db) => {
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_NAME], 'readwrite');
            const store = tx.objectStore(STORE_NAME);

            store.delete(id);

            tx.oncomplete = () => resolve(true);
            tx.onerror = (event) => reject(event.target.error);
        });
    });
}
