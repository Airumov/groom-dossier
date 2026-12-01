const DB_NAME = 'GroomDossierDB';
const DB_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('dogs')) {
        const dogStore = db.createObjectStore('dogs', { keyPath: 'id' });
        dogStore.createIndex('name', 'name', { unique: false });
      }
      if (!db.objectStoreNames.contains('visits')) {
        const visitStore = db.createObjectStore('visits', { keyPath: 'id' });
        visitStore.createIndex('dogId', 'dogId', { unique: false });
        visitStore.createIndex('date', 'date', { unique: false });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function runTx(storeName, mode, operation) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = operation(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

export async function getAllDogs() {
  return runTx('dogs', 'readonly', (s) => s.getAll());
}

export async function saveDog(dog) {
  return runTx('dogs', 'readwrite', (s) => s.put(dog));
}

export async function deleteDogAndVisits(dogId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['dogs', 'visits'], 'readwrite');
    tx.objectStore('dogs').delete(dogId);
    const visitStore = tx.objectStore('visits');
    const idx = visitStore.index('dogId');
    const cursorReq = idx.openCursor(IDBKeyRange.only(dogId));
    cursorReq.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllVisits() {
  return runTx('visits', 'readonly', (s) => s.getAll());
}

export async function saveVisit(visit) {
  return runTx('visits', 'readwrite', (s) => s.put(visit));
}

export async function deleteVisit(visitId) {
  return runTx('visits', 'readwrite', (s) => s.delete(visitId));
}

export async function getSetting(key, fallback = null) {
  const res = await runTx('settings', 'readonly', (s) => s.get(key));
  return res ? res.value : fallback;
}

export async function setSetting(key, value) {
  return runTx('settings', 'readwrite', (s) => s.put({ key, value }));
}

export async function exportAllData() {
  const [dogs, visits, customTags] = await Promise.all([
    getAllDogs(),
    getAllVisits(),
    getSetting('customBehaviorTags', [])
  ]);
  return {
    app: 'GroomDossier',
    version: 1,
    exportedAt: new Date().toISOString(),
    dogs,
    visits,
    customBehaviorTags: customTags
  };
}

export async function importAllData(data, replace = false) {
  if (!data || !Array.isArray(data.dogs) || !Array.isArray(data.visits)) {
    throw new Error('Неверный формат файла резервной копии');
  }
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['dogs', 'visits', 'settings'], 'readwrite');
    const dogStore = tx.objectStore('dogs');
    const visitStore = tx.objectStore('visits');
    const settingsStore = tx.objectStore('settings');

    if (replace) {
      dogStore.clear();
      visitStore.clear();
    }

    for (const dog of data.dogs) {
      if (dog && dog.id && dog.name) dogStore.put(dog);
    }
    for (const visit of data.visits) {
      if (visit && visit.id && visit.dogId) visitStore.put(visit);
    }
    if (Array.isArray(data.customBehaviorTags)) {
      settingsStore.put({ key: 'customBehaviorTags', value: data.customBehaviorTags });
    }

    tx.oncomplete = () => {
      db.close();
      resolve({ dogsCount: data.dogs.length, visitsCount: data.visits.length });
    };
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllData() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['dogs', 'visits', 'settings'], 'readwrite');
    tx.objectStore('dogs').clear();
    tx.objectStore('visits').clear();
    tx.objectStore('settings').clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}
