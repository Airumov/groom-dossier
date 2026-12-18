import {
  getAllDogs,
  saveDog,
  deleteDogAndVisits,
  getAllVisits,
  saveVisit,
  deleteVisit,
  getSetting,
  setSetting,
  exportAllData,
  importAllData,
  clearAllData
} from './db.js';

const DEFAULT_BEHAVIOR_TAGS = [
  { label: 'Кусается', type: 'danger' },
  { label: 'Нужен намордник', type: 'danger' },
  { label: 'Агрессия к собакам', type: 'danger' },
  { label: 'Боится фена', type: 'warn' },
  { label: 'Боится когтереза', type: 'warn' },
  { label: 'Не любит воду', type: 'warn' },
  { label: 'Тревожный / дрожит', type: 'warn' },
  { label: 'Вырывается на столе', type: 'warn' },
  { label: 'Спокойный', type: 'good' },
  { label: 'Любит лакомства', type: 'good' }
];

const DEFAULT_PROCEDURES = [
  'Комплекс',
  'Гигиена',
  'Стрижка',
  'Вычес / Экспресс-линька',
  'Тримминг',
  'Купание и сушка',
  'Когти',
  'Уши / Глаза',
  'Разбор колтунов'
];

// Максимум фотографий на один визит
const MAX_VISIT_PHOTOS = 10;

// Предупреждения по собаке (важное для безопасности и здоровья)
const DOG_WARNINGS = [
  { label: 'Кусается', type: 'danger' },
  { label: 'Огрызается', type: 'warn' },
  { label: 'Боится фена', type: 'warn' },
  { label: 'Боится воды', type: 'warn' },
  { label: 'Не даёт стричь когти', type: 'warn' },
  { label: 'Аллергия', type: 'danger' },
  { label: 'Принимает лекарства', type: 'warn' },
  { label: 'Хроническая болезнь', type: 'danger' },
  { label: 'Беременная сука', type: 'warn' }
];

function getWarningType(label) {
  const found = DOG_WARNINGS.find((w) => w.label === label);
  return found ? found.type : 'warn';
}

const state = {
  dogs: [],
  visits: [],
  customTags: [],
  customProcedures: [],
  activeTab: 'dogs',
  searchQuery: '',
  visitsSearchQuery: '',
  activeFilter: 'all',
  currentDossierDogId: null,
  draftPhoto: null,
  draftVisitPhotos: [],
  selectedTags: [],
  selectedProcedures: [],
  selectedWarnings: [],
  statsPeriod: 'month'
};

const $ = (id) => document.getElementById(id);

// Utilities
function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function todayISO() {
  const d = new Date();
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 10);
}

function addWeeksISO(dateStr, weeks) {
  if (!dateStr || !weeks) return '';
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + Number(weeks) * 7);
  return d.toISOString().slice(0, 10);
}

function diffDaysFromToday(dateStr) {
  if (!dateStr) return null;
  const today = new Date(`${todayISO()}T00:00:00`);
  const target = new Date(`${dateStr}T00:00:00`);
  return Math.round((target - today) / 86400000);
}

function formatDateRu(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}.${m}.${y}`;
}

function formatMoney(num) {
  return `${Number(num || 0).toLocaleString('ru-RU')} ₽`;
}

function normalizePhoneDigits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    return '7' + digits.slice(1);
  }
  return digits;
}

function matchesPhoneQuery(phone, rawQuery) {
  const qDigits = String(rawQuery || '').replace(/\D/g, '');
  if (!qDigits) return false;
  const rawDigits = String(phone || '').replace(/\D/g, '');
  const normPhone = normalizePhoneDigits(phone);
  const altQuery = qDigits.startsWith('8') ? '7' + qDigits.slice(1) : qDigits;
  return (
    rawDigits.includes(qDigits) ||
    normPhone.includes(qDigits) ||
    normPhone.includes(altQuery)
  );
}

function matchesDogSearch(dog, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return true;
  if (matchesPhoneQuery(dog.ownerPhone, q)) return true;
  const dogVisits = state.visits.filter((v) => v.dogId === dog.id);
  const haystack = [
    dog.name,
    dog.breed,
    dog.ownerName,
    dog.ownerPhone,
    dog.ownerMessenger,
    dog.behaviorNotes,
    dog.groomingPrefs,
    ...(dog.behaviorTags || []),
    ...dogVisits.flatMap((v) => [...(v.procedures || []), v.notes || ''])
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(q);
}

function showToast(msg) {
  const toast = $('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add('hidden'), 2600);
}

function getTagType(label) {
  const found = DEFAULT_BEHAVIOR_TAGS.find((t) => t.label === label);
  return found ? found.type : 'neutral';
}

function getDueBadge(nextVisitDate) {
  const diff = diffDaysFromToday(nextVisitDate);
  if (diff === null) return null;
  if (diff < 0) {
    return { text: `Просрочен на ${Math.abs(diff)} дн.`, cls: 'overdue', urgent: true };
  }
  if (diff === 0) {
    return { text: 'Сегодня!', cls: 'overdue', urgent: true };
  }
  if (diff <= 7) {
    return { text: `Через ${diff} дн.`, cls: 'soon', urgent: true };
  }
  return { text: formatDateRu(nextVisitDate), cls: 'ok', urgent: false };
}

// Эффективная дата следующего визита: явная дата, иначе расчёт от последнего визита
function getEffectiveNextVisit(dog) {
  if (dog?.nextVisitDate) return dog.nextVisitDate;
  const lastVisit = state.visits.find((v) => v.dogId === dog.id); // visits отсортированы по дате убыв.
  if (!lastVisit?.date) return null;
  const weeks = Number(dog.visitIntervalWeeks) > 0 ? Number(dog.visitIntervalWeeks) : 4;
  return addWeeksISO(lastVisit.date, weeks);
}

function getDueInfoForDog(dog) {
  return getDueBadge(getEffectiveNextVisit(dog));
}

// Динамический возраст: если известна дата рождения — считаем от неё,
// иначе показываем сохранённую текстовую запись (совместимость со старыми карточками).
function formatAgeFromBirth(birthDateStr) {
  const birth = new Date(`${birthDateStr}T00:00:00`);
  if (isNaN(birth)) return '';
  const now = new Date();
  let months = (now.getFullYear() - birth.getFullYear()) * 12 + (now.getMonth() - birth.getMonth());
  if (now.getDate() < birth.getDate()) months--;
  months = Math.max(0, months);
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return rest === 0 ? 'меньше месяца' : `${rest} ${pluralize(rest, 'месяц', 'месяца', 'месяцев')}`;
  if (rest === 0) return `${years} ${pluralize(years, 'год', 'года', 'лет')}`;
  return `${years} ${pluralize(years, 'год', 'года', 'лет')} ${rest} мес.`;
}

function getDogAgeDisplay(dog) {
  if (dog?.birthDate) return formatAgeFromBirth(dog.birthDate);
  return dog?.age || '';
}

function birthDateMonthsAgo(months) {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
}

function compressImage(file, maxSize = 720, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSize || height > maxSize) {
          if (width > height) {
            height = Math.round((height * maxSize) / width);
            width = maxSize;
          } else {
            width = Math.round((width * maxSize) / height);
            height = maxSize;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Data Loading
async function loadAll() {
  const [dogs, visits, customTags, customProcs] = await Promise.all([
    getAllDogs(),
    getAllVisits(),
    getSetting('customBehaviorTags', []),
    getSetting('customProcedures', [])
  ]);
  state.dogs = dogs.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  state.visits = visits.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  state.customTags = Array.isArray(customTags) ? customTags : [];
  state.customProcedures = Array.isArray(customProcs) ? customProcs : [];
  renderAll();
}

function renderAll() {
  updateHeader();
  updateRemindersBadge();
  updateBackupBanner();
  renderDogsList();
  renderRemindersTab();
  renderStatsTab();
  renderSettingsTab();
  if (state.currentDossierDogId && !$('dossierModal').classList.contains('hidden')) {
    renderDossier(state.currentDossierDogId);
  }
}

function updateHeader() {
  const titles = {
    dogs: ['Питомцы', `${state.dogs.length} ${pluralize(state.dogs.length, 'карточка', 'карточки', 'карточек')}`],
    reminders: ['Визиты и план', 'Напоминания о груминге'],
    stats: ['Доход и статистика', 'Учёт процедур'],
    settings: ['Резервная копия', 'Хранение данных на устройстве']
  };
  const [title, sub] = titles[state.activeTab] || titles.dogs;
  $('headerTitle').textContent = title;
  $('headerSubtitle').textContent = sub;
}

function pluralize(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

// --- Умные напоминания о резервной копии (состояние в localStorage, схема IndexedDB не меняется) ---
const BACKUP_DAYS_LIMIT = 14;
const BACKUP_CHANGES_LIMIT = 10;

function getBackupState() {
  try {
    return {
      lastBackupAt: Number(localStorage.getItem('groomLastBackupAt') || 0),
      changesSinceBackup: Number(localStorage.getItem('groomChangesSinceBackup') || 0),
      snoozedUntil: Number(localStorage.getItem('groomBackupSnoozedUntil') || 0)
    };
  } catch (err) {
    return { lastBackupAt: 0, changesSinceBackup: 0, snoozedUntil: 0 };
  }
}

function markBackupDone() {
  try {
    localStorage.setItem('groomLastBackupAt', String(Date.now()));
    localStorage.setItem('groomChangesSinceBackup', '0');
    localStorage.removeItem('groomBackupSnoozedUntil');
  } catch (err) {}
}

function bumpBackupChanges(step = 1) {
  try {
    const cur = Number(localStorage.getItem('groomChangesSinceBackup') || 0);
    localStorage.setItem('groomChangesSinceBackup', String(cur + step));
  } catch (err) {}
}

function formatDateTimeRu(ts) {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()} в ${hh}:${mi}`;
}

// --- Напоминание клиенту: текст + .ics-файл следующего визита ---
function buildReminderMessage(dog) {
  const ownerPart = dog.ownerName ? `${dog.ownerName}, ` : '';
  const namePart = dog.name || 'питомца';
  const lastVisit = state.visits
    .filter((v) => v.dogId === dog.id)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const lastPart = lastVisit ? ` Последний визит: ${formatDateRu(lastVisit.date)}.` : '';
  const nextPart = dog.nextVisitDate ? ` Предлагаемая дата: ${formatDateRu(dog.nextVisitDate)}.` : '';
  return `${ownerPart}пора записать ${namePart} на груминг 🐾${lastPart}${nextPart} Напишите, какое время удобно, — подберём.`;
}

function icsEscape(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function buildVisitIcs(dog, dateISO) {
  const stamp = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GroomDossier//RU',
    'BEGIN:VEVENT',
    `UID:groom-${dog.id}-${dateISO}@groomdossier`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${dateISO.replace(/-/g, '')}`,
    `SUMMARY:${icsEscape(`Груминг: ${dog.name}`)}`,
    `DESCRIPTION:${icsEscape(
      `Напоминание о груминге. Хозяин: ${dog.ownerName || '-'}${dog.ownerPhone ? `, тел. ${dog.ownerPhone}` : ''}`
    )}`,
    'END:VEVENT',
    'END:VCALENDAR'
  ];
  return lines.join('\r\n');
}

// Поделиться напоминанием: сначала пытаемся отправить .ics + текст через
// системный лист (там доступен и МАКС, если он умеет принимать файлы),
// иначе — только текст, иначе — копируем в буфер обмена.
async function shareReminder(dog) {
  const message = buildReminderMessage(dog);
  const nextDate = dog.nextVisitDate || getEffectiveNextVisit(dog);
  try {
    if (navigator.canShare && nextDate) {
      const safeName = String(dog.name || 'dog').replace(/\s+/g, '_');
      const icsBlob = new Blob([buildVisitIcs(dog, nextDate)], { type: 'text/calendar' });
      const file = new File([icsBlob], `grooming-${safeName}-${nextDate}.ics`, { type: 'text/calendar' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text: message, title: 'Груминг' });
        return;
      }
    }
    if (navigator.share) {
      await navigator.share({ text: message, title: 'Груминг' });
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return; // пользователь закрыл лист
  }
  const copied = await copyTextToClipboard(message);
  if (copied) showToast('Текст напоминания скопирован');
  else showToast(message);
}

async function copyTextToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

// В МАКС нет ссылки на чат по номеру (только max.ru/u/… из приложения), а
// web.max.ru требует входа. Поэтому просто копируем номер клиента: его вставляют
// в поиск «Чаты» → «Найти по номеру», и чат открывается без сохранения контакта.
async function openMaxContact(dog) {
  const phone = normalizePhoneDigits(dog.ownerPhone);
  const copied = phone ? await copyTextToClipboard(`+${phone}`) : false;
  showToast(
    copied
      ? 'Номер скопирован. В МАКС: «Чаты» → «Найти по номеру»'
      : `Номер клиента: +${phone}`
  );
}

function updateRemindersBadge() {
  const urgentCount = state.dogs.filter((d) => {
    const b = getDueInfoForDog(d);
    return b && b.urgent;
  }).length;
  const badge = $('remindersBadge');
  if (urgentCount > 0) {
    badge.textContent = urgentCount;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

// Dogs List & Search
function getFilteredDogs() {
  return state.dogs.filter((dog) => {
    if (state.activeFilter === 'attention') {
      const hasWarn = (dog.behaviorTags || []).some((t) => {
        const type = getTagType(t);
        return type === 'danger' || type === 'warn';
      });
      if (!hasWarn && !dog.behaviorNotes) return false;
    } else if (state.activeFilter === 'due') {
      const b = getDueInfoForDog(dog);
      if (!b || !b.urgent) return false;
    }

    return matchesDogSearch(dog, state.searchQuery);
  });
}

function renderDogsList() {
  const list = $('dogsList');
  const empty = $('dogsEmpty');
  const filtered = getFilteredDogs();

  if (state.dogs.length === 0) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-emoji">🔍</div>
        <h2 class="empty-title">Ничего не найдено</h2>
        <p class="empty-text">Попробуйте изменить запрос или сбросить фильтр.</p>
      </div>`;
    return;
  }

  list.innerHTML = filtered
    .map((dog) => {
      const due = getDueBadge(dog.nextVisitDate);
      const tagsHtml = (dog.behaviorTags || [])
        .slice(0, 4)
        .map((t) => `<span class="tag tag-${getTagType(t)}">${escapeHtml(t)}</span>`)
        .join('');
      const extraTags = (dog.behaviorTags || []).length > 4 ? `<span class="tag">+${dog.behaviorTags.length - 4}</span>` : '';
      const dogVisits = state.visits.filter((v) => v.dogId === dog.id);
      const lastVisit = dogVisits[0];

      return `
        <article class="dog-card" data-dog-id="${dog.id}">
          ${
            dog.photo
              ? `<img class="dog-avatar" src="${dog.photo}" alt="${escapeHtml(dog.name)}">`
              : `<div class="dog-avatar" aria-hidden="true">🐕</div>`
          }
          <div class="dog-card-body">
            <div class="dog-card-top">
              <h3 class="dog-name">${escapeHtml(dog.name)}${dog.warnings?.length ? ` <span class="warn-badge" title="Есть предупреждения">⚠️</span>` : ''}</h3>
              ${due ? `<span class="due-pill ${due.cls}">${escapeHtml(due.text)}</span>` : ''}
            </div>
            <div class="dog-breed">${escapeHtml(dog.breed || 'Порода не указана')}${dog.weight ? ` • ${escapeHtml(dog.weight)} кг` : ''}</div>
            ${
              dog.ownerName || dog.ownerPhone
                ? `<div class="dog-owner-line">👤 ${escapeHtml(dog.ownerName || '')} ${dog.ownerPhone ? `• ${escapeHtml(dog.ownerPhone)}` : ''}</div>`
                : ''
            }
            ${
              dogVisits.length
                ? `<div class="dog-visit-summary">📅 Визитов: ${dogVisits.length} • последний ${formatDateRu(lastVisit.date)}</div>`
                : ''
            }
            ${tagsHtml ? `<div class="tags-row">${tagsHtml}${extraTags}</div>` : ''}
          </div>
        </article>`;
    })
    .join('');

  list.querySelectorAll('.dog-card').forEach((card) => {
    card.addEventListener('click', () => openDossier(card.dataset.dogId));
  });
}

// Плашка-напоминание о резервной копии на вкладке «Питомцы»
function updateBackupBanner() {
  const el = $('backupBanner');
  if (!el) return;
  const st = getBackupState();
  const now = Date.now();
  const daysSince = st.lastBackupAt ? Math.floor((now - st.lastBackupAt) / 86400000) : null;
  const neverDone = !st.lastBackupAt && state.dogs.length > 0;
  const tooOld = st.lastBackupAt && daysSince > BACKUP_DAYS_LIMIT;
  const tooMany = st.changesSinceBackup >= BACKUP_CHANGES_LIMIT;
  const snoozed = st.snoozedUntil > now;

  let reason = '';
  if (tooOld) reason = `Давно не делали резервную копию (${daysSince} дн.)`;
  else if (neverDone) reason = 'Резервную копию ещё не делали';
  else if (tooMany) {
    reason = `Накопилось ${st.changesSinceBackup} ${pluralize(st.changesSinceBackup, 'изменение', 'изменения', 'изменений')} без бэкапа`;
  }

  if (!reason || snoozed) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }

  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="backup-banner-text">💾 ${escapeHtml(reason)}</div>
    <div class="backup-banner-actions">
      <button id="bannerBackupBtn" class="btn btn-primary btn-sm" type="button">Сохранить копию</button>
      <button id="bannerLaterBtn" class="btn btn-secondary btn-sm" type="button">Позже</button>
    </div>`;

  $('bannerBackupBtn').addEventListener('click', () => {
    exportBackupToFile();
  });
  $('bannerLaterBtn').addEventListener('click', () => {
    try {
      localStorage.setItem('groomBackupSnoozedUntil', String(Date.now() + 24 * 3600 * 1000));
    } catch (err) {}
    el.classList.add('hidden');
  });
}

// Dossier Detail Modal
function openDossier(dogId) {
  state.currentDossierDogId = dogId;
  renderDossier(dogId);
  openLayer('dossierModal');
}

function renderDossier(dogId) {
  const dog = state.dogs.find((d) => d.id === dogId);
  if (!dog) {
    $('dossierModal').classList.add('hidden');
    return;
  }

  const dogVisits = state.visits.filter((v) => v.dogId === dogId);
  const totalSpent = dogVisits.reduce((sum, v) => sum + Number(v.price || 0), 0);
  const due = getDueInfoForDog(dog);

  const phoneDigits = normalizePhoneDigits(dog.ownerPhone);
  const tgHandle = (dog.ownerMessenger || '').trim().replace(/^@/, '');
  const reminderText = buildReminderMessage(dog);

  const tagsHtml = (dog.behaviorTags || []).length
    ? dog.behaviorTags.map((t) => `<span class="tag tag-${getTagType(t)}">${escapeHtml(t)}</span>`).join('')
    : '<span class="dog-breed">Теги не выбраны</span>';

  const metaParts = [dog.breed, getDogAgeDisplay(dog), dog.weight ? `${dog.weight} кг` : '', dog.gender].filter(Boolean);

  $('dossierBody').innerHTML = `
    <div class="dossier-hero">
      ${
        dog.photo
          ? `<img id="dossierPhotoImg" class="dossier-photo" src="${dog.photo}" alt="${escapeHtml(dog.name)}">`
          : `<div class="dossier-photo">🐕</div>`
      }
      <div>
        <h2 class="dossier-title">${escapeHtml(dog.name)}</h2>
        <div class="dossier-meta">${escapeHtml(metaParts.join(' • ') || 'Детали не указаны')}</div>
        ${due ? `<span class="due-pill ${due.cls}">След. визит: ${escapeHtml(due.text)}</span>` : ''}
      </div>
    </div>

    ${
      dog.warnings && dog.warnings.length
        ? `<div class="warning-banner">
            <div class="warning-banner-title">⚠️ Внимание</div>
            <div class="warning-tags">${dog.warnings
              .map((w) => `<span class="tag tag-${getWarningType(w)}">${escapeHtml(w)}</span>`)
              .join('')}</div>
          </div>`
        : ''
    }

    <div class="dossier-card">
      <div class="dossier-card-title">
        <span>Поведение и особенности</span>
      </div>
      <div class="tags-row">${tagsHtml}</div>
      ${dog.behaviorNotes ? `<p class="info-text" style="margin-top:10px">${escapeHtml(dog.behaviorNotes)}</p>` : ''}
    </div>

    ${
      dog.groomingPrefs
        ? `<div class="dossier-card">
            <div class="dossier-card-title"><span>Стрижка и косметика</span></div>
            <p class="info-text">${escapeHtml(dog.groomingPrefs)}</p>
          </div>`
        : ''
    }

    <div class="dossier-card">
      <div class="dossier-card-title"><span>Контакты хозяина</span></div>
      <p class="info-text"><strong>${escapeHtml(dog.ownerName || 'Имя не указано')}</strong></p>
      ${dog.ownerPhone ? `<p class="info-text" style="margin-top:4px">${escapeHtml(dog.ownerPhone)}</p>` : ''}
      ${dog.ownerMessenger ? `<p class="info-text" style="margin-top:2px;color:var(--text-muted)">${escapeHtml(dog.ownerMessenger)}</p>` : ''}
      <div class="contact-actions">
        ${phoneDigits ? `<a class="contact-btn call" href="tel:+${phoneDigits}">📞 Позвонить</a>` : ''}
        ${phoneDigits ? `<a class="contact-btn" href="https://wa.me/${phoneDigits}${reminderText ? `?text=${encodeURIComponent(reminderText)}` : ''}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ''}
        ${tgHandle ? `<a class="contact-btn" href="https://t.me/${encodeURIComponent(tgHandle)}${reminderText ? `?text=${encodeURIComponent(reminderText)}` : ''}" target="_blank" rel="noopener">✈️ Telegram</a>` : ''}
        ${phoneDigits ? `<button type="button" class="contact-btn" id="maxContactBtn">✉️ МАКС</button>` : ''}
        <button type="button" class="contact-btn" id="remindClientBtn">📅 Напомнить</button>
      </div>
    </div>

    <div class="dossier-card">
      <div class="dossier-card-title">
        <span>История визитов (${dogVisits.length}) • ${formatMoney(totalSpent)}</span>
        <button id="addVisitFromDossierBtn" class="btn btn-primary btn-sm" type="button">+ Визит</button>
      </div>
      ${
        dogVisits.length === 0
          ? `<p class="dog-breed">Визитов пока нет. Нажмите «+ Визит», чтобы записать первый груминг.</p>`
          : dogVisits
              .map(
                (v) => `
              <div class="visit-item">
                <div class="visit-top">
                  <span>${formatDateRu(v.date)}</span>
                  <div>
                    <span class="visit-price">${v.price ? formatMoney(v.price) : '—'}</span>
                    <button class="visit-edit" data-visit-id="${v.id}" type="button" title="Редактировать визит">✏️</button>
                    <button class="visit-del" data-visit-id="${v.id}" type="button" title="Удалить визит">🗑</button>
                  </div>
                </div>
                ${v.procedures && v.procedures.length ? `<div class="visit-procs">${escapeHtml(v.procedures.join(', '))}</div>` : ''}
                ${v.notes ? `<div class="visit-notes">${escapeHtml(v.notes)}</div>` : ''}
                ${
                  v.photos && v.photos.length
                    ? `<div class="visit-gallery">${v.photos
                        .map((src, idx) => `<img class="visit-gallery-img" src="${src}" data-visit-id="${v.id}" data-photo-idx="${idx}" alt="Фото визита ${idx + 1}">`)
                        .join('')}</div>`
                    : ''
                }
              </div>`
              )
              .join('')
      }
    </div>
  `;

  const photoImg = $('dossierPhotoImg');
  if (photoImg) {
    photoImg.addEventListener('click', () => {
      openLightbox([dog.photo], 0);
    });
  }

  $('dossierBody').querySelectorAll('.visit-gallery-img').forEach((img) => {
    img.addEventListener('click', () => {
      const visit = dogVisits.find((v) => v.id === img.dataset.visitId);
      const idx = Number(img.dataset.photoIdx || 0);
      if (visit?.photos?.length) {
        openLightbox(visit.photos, idx);
      }
    });
  });

  $('addVisitFromDossierBtn').addEventListener('click', () => openVisitForm(dog.id));

  const maxBtn = $('maxContactBtn');
  if (maxBtn) maxBtn.addEventListener('click', () => openMaxContact(dog));

  const remindBtn = $('remindClientBtn');
  if (remindBtn) remindBtn.addEventListener('click', () => shareReminder(dog));

  $('dossierBody').querySelectorAll('.visit-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const visit = state.visits.find((v) => v.id === btn.dataset.visitId);
      if (visit) openVisitForm(dog.id, visit);
    });
  });

  $('dossierBody').querySelectorAll('.visit-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Удалить этот визит из истории?')) return;
      await deleteVisit(btn.dataset.visitId);
      showToast('Визит удалён');
      await loadAll();
    });
  });
}

// Add / Edit Dog Modal
function renderBehaviorPicker() {
  // Все теги: пресеты, сохранённые кастомные и все выбранные у карточки —
  // чтобы кастомные теги не пропадали при рендере и не терялись при сохранении.
  const allLabels = [
    ...DEFAULT_BEHAVIOR_TAGS.map((t) => t.label),
    ...state.customTags,
    ...state.selectedTags
  ].filter((label, idx, arr) => label && arr.indexOf(label) === idx);
  $('behaviorTagsPicker').innerHTML = allLabels
    .map((label) => {
      const selected = state.selectedTags.includes(label);
      const type = getTagType(label);
      const isCustom = !DEFAULT_BEHAVIOR_TAGS.some((t) => t.label === label);
      return `<span class="chip-wrap"><button type="button" class="pick-chip ${selected ? `selected type-${type}` : ''}" data-tag="${escapeHtml(label)}">${escapeHtml(label)}</button>${isCustom ? `<button type="button" class="chip-delete-btn" data-delete-tag="${escapeHtml(label)}" title="Удалить тег" aria-label="Удалить тег ${escapeHtml(label)}">×</button>` : ''}</span>`;
    })
    .join('');

  $('behaviorTagsPicker').querySelectorAll('.pick-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const tag = chip.dataset.tag;
      if (state.selectedTags.includes(tag)) {
        state.selectedTags = state.selectedTags.filter((t) => t !== tag);
      } else {
        state.selectedTags.push(tag);
      }
      renderBehaviorPicker();
    });
  });

  // Удаление кастомного тега из списка пресетов. Карточки собак не переписываем:
  // если тег уже использован, он остаётся в записях и продолжает отображаться.
  $('behaviorTagsPicker').querySelectorAll('.chip-delete-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const tag = btn.dataset.deleteTag;
      if (DEFAULT_BEHAVIOR_TAGS.some((t) => t.label === tag)) return;
      if (!confirm(`Удалить тег «${tag}» из списка пресетов?\n\nНа карточках собак тег останется, если он уже использован.`)) return;
      state.customTags = state.customTags.filter((t) => t !== tag);
      state.selectedTags = state.selectedTags.filter((t) => t !== tag);
      await setSetting('customBehaviorTags', state.customTags);
      renderBehaviorPicker();
      showToast('Тег удалён');
    });
  });
}

function renderWarningsPicker() {
  $('warningsPicker').innerHTML = DOG_WARNINGS.map(
    (w) => `
      <button type="button" class="pick-chip ${state.selectedWarnings.includes(w.label) ? `selected type-${w.type}` : ''}" data-warn="${escapeHtml(w.label)}">${escapeHtml(w.label)}</button>`
  ).join('');

  $('warningsPicker').querySelectorAll('.pick-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const label = chip.dataset.warn;
      if (state.selectedWarnings.includes(label)) {
        state.selectedWarnings = state.selectedWarnings.filter((w) => w !== label);
      } else {
        state.selectedWarnings.push(label);
      }
      renderWarningsPicker();
    });
  });
}

// Предупреждения собаки в форме визита — крупно, до начала работы
function updateVisitWarningBanner(dogId) {
  const banner = $('visitWarningBanner');
  if (!banner) return;
  const dog = state.dogs.find((d) => d.id === dogId);
  const ws = dog?.warnings || [];
  if (ws.length) {
    banner.classList.remove('hidden');
    banner.innerHTML = `<div class="warning-banner-title">⚠️ ${escapeHtml(dog.name)}</div><div class="warning-tags">${ws
      .map((w) => `<span class="tag tag-${getWarningType(w)}">${escapeHtml(w)}</span>`)
      .join('')}</div>`;
  } else {
    banner.classList.add('hidden');
    banner.innerHTML = '';
  }
}

function updatePhotoPreview(photoData) {
  state.draftPhoto = photoData || null;
  if (photoData) {
    $('dogPhotoPreview').src = photoData;
    $('dogPhotoPreview').classList.remove('hidden');
    $('photoPlaceholder').classList.add('hidden');
    $('removePhotoBtn').classList.remove('hidden');
  } else {
    $('dogPhotoPreview').src = '';
    $('dogPhotoPreview').classList.add('hidden');
    $('photoPlaceholder').classList.remove('hidden');
    $('removePhotoBtn').classList.add('hidden');
  }
}

function openDogForm(dog = null) {
  $('dogForm').reset();
  $('dogIdInput').value = dog ? dog.id : '';
  $('dogFormTitle').textContent = dog ? 'Редактировать досье' : 'Новый питомец';

  $('dogNameInput').value = dog?.name || '';
  $('dogBreedInput').value = dog?.breed || '';
  $('dogWeightInput').value = dog?.weight || '';
  $('dogAgeInput').value = dog?.age || '';
  $('dogBirthDateInput').value = dog?.birthDate || '';
  state.selectedWarnings = [...(dog?.warnings || [])];
  renderWarningsPicker();
  $('dogGenderInput').value = dog?.gender || '';
  $('ownerNameInput').value = dog?.ownerName || '';
  $('ownerPhoneInput').value = dog?.ownerPhone || '';
  $('ownerMessengerInput').value = dog?.ownerMessenger || '';
  $('behaviorNotesInput').value = dog?.behaviorNotes || '';
  $('groomingPrefsInput').value = dog?.groomingPrefs || '';
  $('visitIntervalInput').value = dog?.visitIntervalWeeks ?? '4';
  $('nextVisitDateInput').value = dog?.nextVisitDate || '';

  state.selectedTags = [...(dog?.behaviorTags || [])];
  updatePhotoPreview(dog?.photo || null);
  renderBehaviorPicker();

  if (dog) {
    $('deleteDogWrap').classList.remove('hidden');
  } else {
    $('deleteDogWrap').classList.add('hidden');
  }

  openLayer('dogFormModal');
}

async function handleSaveDog() {
  const name = $('dogNameInput').value.trim();
  if (!name) {
    showToast('Укажите кличку собаки');
    $('dogNameInput').focus();
    return;
  }

  const existingId = $('dogIdInput').value;
  const existing = existingId ? state.dogs.find((d) => d.id === existingId) : null;
  const now = new Date().toISOString();

  const dog = {
    id: existingId || uid('dog'),
    name,
    breed: $('dogBreedInput').value.trim(),
    weight: $('dogWeightInput').value.trim(),
    age: $('dogAgeInput').value.trim(),
    birthDate: $('dogBirthDateInput').value || null,
    warnings: [...state.selectedWarnings],
    gender: $('dogGenderInput').value,
    photo: state.draftPhoto,
    ownerName: $('ownerNameInput').value.trim(),
    ownerPhone: $('ownerPhoneInput').value.trim(),
    ownerMessenger: $('ownerMessengerInput').value.trim(),
    behaviorTags: [...state.selectedTags],
    behaviorNotes: $('behaviorNotesInput').value.trim(),
    groomingPrefs: $('groomingPrefsInput').value.trim(),
    visitIntervalWeeks: Number($('visitIntervalInput').value || 0),
    nextVisitDate: $('nextVisitDateInput').value,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  await saveDog(dog);
  bumpBackupChanges();
  uiCloseLayer('dogFormModal');
  showToast(existing ? 'Досье обновлено' : 'Питомец добавлен');
  await loadAll();
}

// Add Visit Modal
function renderProceduresPicker() {
  // Все процедуры: пресеты, сохранённые пользовательские и выбранные —
  // чтобы свои названия не пропадали при рендере и не терялись при сохранении.
  const allProcs = [
    ...DEFAULT_PROCEDURES,
    ...state.customProcedures,
    ...state.selectedProcedures
  ].filter((p, idx, arr) => p && arr.indexOf(p) === idx);
  $('proceduresPicker').innerHTML = allProcs.map((proc) => {
    const selected = state.selectedProcedures.includes(proc);
    return `<button type="button" class="pick-chip ${selected ? 'selected' : ''}" data-proc="${escapeHtml(proc)}">${escapeHtml(proc)}</button>`;
  }).join('');

  $('proceduresPicker').querySelectorAll('.pick-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const proc = chip.dataset.proc;
      if (state.selectedProcedures.includes(proc)) {
        state.selectedProcedures = state.selectedProcedures.filter((p) => p !== proc);
      } else {
        state.selectedProcedures.push(proc);
      }
      renderProceduresPicker();
    });
  });
}

function renderVisitPhotosGrid() {
  const grid = $('visitPhotosGrid');
  const label = $('visitPhotosInputLabel');
  if (!state.draftVisitPhotos.length) {
    grid.innerHTML = '';
    if (label) label.textContent = '📷 Добавить фото (можно несколько)';
    return;
  }
  grid.innerHTML = state.draftVisitPhotos
    .map(
      (src, idx) => `
      <div class="visit-photo-thumb">
        <img src="${src}" alt="Фото ${idx + 1}">
        <button type="button" class="visit-photo-remove" data-photo-idx="${idx}" aria-label="Удалить фото">✕</button>
      </div>`
    )
    .join('');

  grid.querySelectorAll('.visit-photo-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.photoIdx);
      state.draftVisitPhotos.splice(idx, 1);
      renderVisitPhotosGrid();
    });
  });

  if (label) label.textContent = `📷 Добавить фото (ещё ${Math.max(0, MAX_VISIT_PHOTOS - state.draftVisitPhotos.length)})`;
}

function openVisitForm(dogId, visit = null) {
  $('visitForm').reset();
  $('visitIdInput').value = visit ? visit.id : '';
  $('visitDogIdInput').value = dogId;
  updateVisitWarningBanner(dogId);
  $('visitFormTitle').textContent = visit ? 'Редактировать визит' : 'Новый визит';
  $('visitDateInput').value = visit?.date || todayISO();
  $('visitPriceInput').value = visit?.price || '';
  $('visitNotesInput').value = visit?.notes || '';
  $('updateNextVisitCheck').checked = !visit;

  const procs = visit?.procedures || ['Комплекс'];
  state.selectedProcedures = [...procs];
  $('visitCustomProcInput').value = '';

  state.draftVisitPhotos = [...(visit?.photos || [])];
  renderVisitPhotosGrid();
  renderProceduresPicker();
  openLayer('visitFormModal');
}

async function handleSaveVisit() {
  const visitId = $('visitIdInput').value;
  const dogId = $('visitDogIdInput').value;
  const date = $('visitDateInput').value;
  if (!dogId || !date) {
    showToast('Укажите дату визита');
    return;
  }

  // Чипы уже содержат выбор; вводимое вручную название добавляем в визит
  // и сохраняем в список частых процедур, чтобы потом выбирать чипом.
  const typed = $('visitCustomProcInput').value.trim();
  const procedures = [...state.selectedProcedures];
  if (typed) {
    const parts = typed.split(',').map((s) => s.trim()).filter(Boolean);
    parts.forEach((p) => {
      if (!procedures.includes(p)) procedures.push(p);
    });
    const newCustom = parts.filter((p) => !DEFAULT_PROCEDURES.includes(p) && !state.customProcedures.includes(p));
    if (newCustom.length) {
      state.customProcedures.push(...newCustom);
      await setSetting('customProcedures', state.customProcedures);
    }
  }

  const existing = visitId ? state.visits.find((v) => v.id === visitId) : null;
  const visit = {
    id: visitId || uid('vis'),
    dogId,
    date,
    price: Number($('visitPriceInput').value || 0),
    procedures,
    photos: [...state.draftVisitPhotos],
    notes: $('visitNotesInput').value.trim(),
    createdAt: existing?.createdAt || new Date().toISOString()
  };

  await saveVisit(visit);
  bumpBackupChanges();

  const dog = state.dogs.find((d) => d.id === dogId);
  if (dog) {
    const updatedDog = { ...dog, updatedAt: new Date().toISOString() };
    if ($('updateNextVisitCheck').checked && Number(dog.visitIntervalWeeks) > 0) {
      updatedDog.nextVisitDate = addWeeksISO(date, dog.visitIntervalWeeks);
    }
    await saveDog(updatedDog);
  }

  uiCloseLayer('visitFormModal');
  showToast(existing ? 'Визит обновлён' : 'Визит сохранён');
  await loadAll();
}

// Reminders Tab
function renderRemindersTab() {
  const container = $('remindersContent');
  const q = state.visitsSearchQuery.trim();
  const matchingDogIds = new Set(
    state.dogs.filter((d) => matchesDogSearch(d, q)).map((d) => d.id)
  );

  const dueDogs = state.dogs
    .filter((d) => !q || matchingDogIds.has(d.id))
    .map((d) => {
      const nextDate = getEffectiveNextVisit(d);
      return { dog: d, diff: diffDaysFromToday(nextDate), badge: getDueBadge(nextDate) };
    })
    .filter((x) => x.badge)
    .sort((a, b) => a.diff - b.diff);

  const overdue = dueDogs.filter((x) => x.diff <= 0);
  const thisWeek = dueDogs.filter((x) => x.diff > 0 && x.diff <= 7);
  const later = dueDogs.filter((x) => x.diff > 7);

  const filteredVisits = state.visits.filter((v) => {
    if (!q) return true;
    if (matchingDogIds.has(v.dogId)) return true;
    const text = [...(v.procedures || []), v.notes || '', formatDateRu(v.date), String(v.price || ''), formatMoney(v.price)].join(' ').toLowerCase();
    return text.includes(q.toLowerCase());
  });

  const renderGroup = (title, items) => {
    if (items.length === 0) return '';
    return `
      <h3 class="section-heading">${title} (${items.length})</h3>
      <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px;">
        ${items
          .map(
            ({ dog, badge }) => `
          <article class="dog-card" data-dog-id="${dog.id}">
            ${
              dog.photo
                ? `<img class="dog-avatar" src="${dog.photo}" alt="${escapeHtml(dog.name)}">`
                : `<div class="dog-avatar">🐕</div>`
            }
            <div class="dog-card-body">
              <div class="dog-card-top">
                <h3 class="dog-name">${escapeHtml(dog.name)}${dog.warnings?.length ? ` <span class="warn-badge" title="Есть предупреждения">⚠️</span>` : ''}</h3>
                <span class="due-pill ${badge.cls}">${escapeHtml(badge.text)}</span>
              </div>
              <div class="dog-breed">${escapeHtml(dog.breed || 'Порода не указана')}</div>
              <div class="dog-owner-line">👤 ${escapeHtml(dog.ownerName || 'Хозяин')} ${dog.ownerPhone ? `• ${escapeHtml(dog.ownerPhone)}` : ''}</div>
            </div>
          </article>`
          )
          .join('')}
      </div>`;
  };

  if (dueDogs.length === 0 && filteredVisits.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-emoji">${q ? '🔍' : '📅'}</div>
        <h2 class="empty-title">${q ? 'Визиты не найдены' : 'Пока нет напоминаний'}</h2>
        <p class="empty-text">${q ? 'Попробуйте другую кличку или номер телефона.' : 'Укажите дату следующего визита в карточке питомца или запишите визит — здесь появится список тех, кого пора пригласить на груминг.'}</p>
      </div>`;
    return;
  }

  const recentVisitsHtml = filteredVisits.slice(0, q ? 50 : 15).map((v) => {
    const dog = state.dogs.find((d) => d.id === v.dogId);
    return `
      <div class="visit-item" data-dog-id="${v.dogId}" style="cursor:pointer;">
        <div class="visit-top">
          <span>${escapeHtml(dog ? dog.name : 'Питомец')} • ${formatDateRu(v.date)}</span>
          <span class="visit-price">${v.price ? formatMoney(v.price) : '—'}</span>
        </div>
        ${dog?.ownerPhone ? `<div class="visit-notes">👤 ${escapeHtml(dog.ownerName || '')} ${escapeHtml(dog.ownerPhone)}</div>` : ''}
        ${v.procedures?.length ? `<div class="visit-procs">${escapeHtml(v.procedures.join(', '))}</div>` : ''}
        ${v.notes ? `<div class="visit-notes">${escapeHtml(v.notes)}</div>` : ''}
        ${
          v.photos && v.photos.length
            ? `<div class="visit-gallery">${v.photos
                .map((src, idx) => `<img class="visit-gallery-img" src="${src}" data-visit-id="${v.id}" data-photo-idx="${idx}" alt="Фото визита ${idx + 1}">`)
                .join('')}</div>`
            : ''
        }
      </div>`;
  }).join('');

  container.innerHTML = `
    ${renderGroup('🔥 Пора пригласить / Просрочено', overdue)}
    ${renderGroup('📆 На этой неделе', thisWeek)}
    ${renderGroup('🗓 Запланировано позже', later)}
    ${
      filteredVisits.length
        ? `<h3 class="section-heading">${q ? `Найденные визиты (${filteredVisits.length})` : 'История визитов'}</h3>
           <div class="dossier-card">${recentVisitsHtml}</div>`
        : ''
    }
  `;

  container.querySelectorAll('.visit-gallery-img').forEach((img) => {
    img.addEventListener('click', (e) => {
      e.stopPropagation();
      const visit = filteredVisits.find((v) => v.id === img.dataset.visitId);
      const idx = Number(img.dataset.photoIdx || 0);
      if (visit?.photos?.length) {
        openLightbox(visit.photos, idx);
      }
    });
  });

  container.querySelectorAll('[data-dog-id]').forEach((el) => {
    el.addEventListener('click', () => openDossier(el.dataset.dogId));
  });
}

// Stats Tab
// Клиенты, у которых следующий визит (явный или по интервалу) уже просрочен
function buildOverdueClients() {
  const today = todayISO();
  return state.dogs
    .map((d) => {
      const next = getEffectiveNextVisit(d);
      if (!next || next >= today) return null;
      const diff = diffDaysFromToday(next);
      return { dog: d, overdueDays: Math.abs(diff) };
    })
    .filter(Boolean)
    .sort((a, b) => b.overdueDays - a.overdueDays);
}

function renderStatsTab() {
  const container = $('statsContent');
  const period = state.statsPeriod || 'month';
  const today = todayISO();
  const [curYear, curMonth] = today.split('-').map(Number);

  const quarterIdx = Math.floor((curMonth - 1) / 3); // 0..3
  const quarterStartMonth = quarterIdx * 3 + 1;
  const quarterStart = `${curYear}-${String(quarterStartMonth).padStart(2, '0')}-01`;
  const qEndYear = quarterStartMonth + 3 > 12 ? curYear + 1 : curYear;
  const qEndMonth = quarterStartMonth + 3 > 12 ? quarterStartMonth + 3 - 12 : quarterStartMonth + 3;
  const quarterEnd = `${qEndYear}-${String(qEndMonth).padStart(2, '0')}-01`;

  const inPeriod = (date) => {
    if (!date) return false;
    if (period === 'all') return true;
    if (period === 'month') return date.startsWith(today.slice(0, 7));
    if (period === 'year') return date.startsWith(today.slice(0, 4));
    return date >= quarterStart && date < quarterEnd;
  };

  const periodVisits = state.visits.filter((v) => inPeriod(v.date));
  const periodRevenue = periodVisits.reduce((s, v) => s + Number(v.price || 0), 0);
  const totalRevenue = state.visits.reduce((s, v) => s + Number(v.price || 0), 0);
  const paidPeriodVisits = periodVisits.filter((v) => Number(v.price) > 0);
  const avgCheck = paidPeriodVisits.length ? Math.round(periodRevenue / paidPeriodVisits.length) : 0;
  const periodLabels = { month: 'за этот месяц', quarter: 'за квартал', year: 'за год', all: 'за всё время' };

  const procCounts = {};
  for (const v of state.visits) {
    for (const p of v.procedures || []) {
      procCounts[p] = (procCounts[p] || 0) + 1;
    }
  }
  const topProcs = Object.entries(procCounts).sort((a, b) => b[1] - a[1]).slice(0, 6);

  // Клиентская аналитика
  const totalDogs = state.dogs.length;
  const ninetyDaysAgo = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  const activeClients = state.dogs.filter((d) =>
    state.visits.some((v) => v.dogId === d.id && (v.date || '') >= ninetyDaysAgo)
  ).length;
  const repeatClients = state.dogs.filter(
    (d) => state.visits.filter((v) => v.dogId === d.id).length >= 2
  ).length;
  const overdueClients = buildOverdueClients();

  const segBtns = [
    ['month', 'Месяц'],
    ['quarter', 'Квартал'],
    ['year', 'Год'],
    ['all', 'Всё время']
  ]
    .map(([key, label]) => `<button class="seg-btn ${period === key ? 'active' : ''}" data-period="${key}" type="button">${label}</button>`)
    .join('');

  container.innerHTML = `
    <div class="segmented">${segBtns}</div>
    <div class="stat-grid">
      <div class="stat-box">
        <div class="stat-val">${formatMoney(periodRevenue)}</div>
        <div class="stat-label">Доход ${periodLabels[period]}</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${periodVisits.length}</div>
        <div class="stat-label">Визитов ${periodLabels[period]}</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${formatMoney(avgCheck)}</div>
        <div class="stat-label">Средний чек ${periodLabels[period]}</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${formatMoney(totalRevenue)}</div>
        <div class="stat-label">Всего за всё время</div>
      </div>
    </div>

    <div class="dossier-card">
      <div class="dossier-card-title"><span>Популярные процедуры</span></div>
      ${
        topProcs.length
          ? topProcs
              .map(
                ([name, count]) => `
              <div class="visit-item" style="display:flex;justify-content:space-between;">
                <span>${escapeHtml(name)}</span>
                <strong>${count}</strong>
              </div>`
              )
              .join('')
          : '<p class="dog-breed">Пока нет записанных визитов.</p>'
      }
    </div>

    <h3 class="section-heading">Клиенты</h3>
    <div class="stat-grid">
      <div class="stat-box">
        <div class="stat-val">${totalDogs}</div>
        <div class="stat-label">Всего клиентов</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${activeClients}</div>
        <div class="stat-label">Приходили за 90 дн.</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${overdueClients.length}</div>
        <div class="stat-label">Просрочили визит</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${totalDogs ? Math.round((repeatClients / totalDogs) * 100) : 0}%</div>
        <div class="stat-label">Повторных (2+ визита)</div>
      </div>
    </div>

    <div class="dossier-card">
      <div class="dossier-card-title"><span>Пора напомнить о визите</span></div>
      ${
        overdueClients.length
          ? overdueClients
              .map(
                ({ dog, overdueDays }) => `
            <div class="visit-item">
              <div class="visit-top">
                <span><strong>${escapeHtml(dog.name)}</strong> • ${overdueDays} ${pluralize(overdueDays, 'день', 'дня', 'дней')} просрочки</span>
              </div>
              <div class="dog-owner-line">👤 ${escapeHtml(dog.ownerName || 'Хозяин')}${dog.ownerPhone ? ` • ${escapeHtml(dog.ownerPhone)}` : ''}</div>
              <div class="contact-actions">
                ${normalizePhoneDigits(dog.ownerPhone) ? `<a class="contact-btn" href="https://wa.me/${normalizePhoneDigits(dog.ownerPhone)}?text=${encodeURIComponent(buildReminderMessage(dog))}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ''}
                ${normalizePhoneDigits(dog.ownerPhone) ? `<button type="button" class="contact-btn max-copy-btn" data-max-dog-id="${dog.id}">✉️ МАКС</button>` : ''}
                <button type="button" class="contact-btn remind-share-btn" data-remind-dog-id="${dog.id}">📅 Напомнить</button>
              </div>
            </div>`
              )
              .join('')
          : '<p class="dog-breed">Все клиенты в графике — просрочек нет.</p>'
      }
    </div>
  `;

  container.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.statsPeriod = btn.dataset.period;
      renderStatsTab();
    });
  });

  container.querySelectorAll('.max-copy-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dog = state.dogs.find((d) => d.id === btn.dataset.maxDogId);
      if (dog) openMaxContact(dog);
    });
  });

  container.querySelectorAll('.remind-share-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dog = state.dogs.find((d) => d.id === btn.dataset.remindDogId);
      if (dog) shareReminder(dog);
    });
  });
}

// Экспорт бэкапа в JSON; имя файла с текущей датой: groom-dossier-backup-YYYY-MM-DD.json
async function exportBackupToFile() {
  const data = await exportAllData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `groom-dossier-backup-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  markBackupDone();
  showToast('Резервная копия скачана');
  updateBackupBanner();
  if (state.activeTab === 'settings') renderSettingsTab();
}

// Settings / Backup Tab
function renderSettingsTab() {
  const backupState = getBackupState();
  const lastBackupText = backupState.lastBackupAt
    ? `Последняя копия: ${formatDateTimeRu(backupState.lastBackupAt)}`
    : 'Резервная копия ещё не создавалась';
  $('settingsContent').innerHTML = `
    <div class="settings-card">
      <h3>💾 Резервная копия (JSON)</h3>
      <p class="backup-meta">${lastBackupText}</p>
      <p>Все карточки, фото и визиты хранятся локально в памяти телефона. Рекомендуем периодически сохранять файл копии, чтобы не потерять базу при смене телефона или очистке браузера.</p>
      <button id="exportBackupBtn" class="btn btn-primary" type="button">Скачать резервную копию</button>
      <label for="importBackupInput" class="btn btn-secondary" style="cursor:pointer;">Загрузить из файла (восстановить)</label>
      <input id="importBackupInput" type="file" accept="application/json,.json" class="hidden">
    </div>

    <div class="settings-card">
      <h3>📱 Установка на телефон</h3>
      <p><strong>iPhone (Safari):</strong> нажмите «Поделиться» (квадрат со стрелкой) → «На экран „Домой“».<br><strong>Android (Chrome):</strong> нажмите меню «⋮» → «Добавить на гл. экран» / «Установить приложение».</p>
    </div>

    <div class="settings-card">
      <h3>🧪 Демо-данные и очистка</h3>
      <p>Можно загрузить 3 тестовых досье для проверки интерфейса или полностью очистить базу.</p>
      <button id="settingsDemoBtn" class="btn btn-secondary" type="button">Добавить 3 демо-питомца</button>
      <button id="clearAllBtn" class="btn btn-danger-outline" type="button">Очистить всю базу</button>
    </div>
  `;

  $('exportBackupBtn').addEventListener('click', () => exportBackupToFile());

  $('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const replace = confirm('Заменить текущую базу данными из файла?\n\nОК — заменить полностью\nОтмена — объединить (добавить к текущей)');
      const res = await importAllData(json, replace);
      markBackupDone();
      showToast(`Загружено: ${res.dogsCount} пит., ${res.visitsCount} виз.`);
      await loadAll();
    } catch (err) {
      alert(`Ошибка импорта: ${err.message}`);
    } finally {
      e.target.value = '';
    }
  });

  $('settingsDemoBtn').addEventListener('click', loadDemoData);
  $('clearAllBtn').addEventListener('click', async () => {
    if (!confirm('Точно удалить ВСЕ карточки собак и историю визитов? Это действие необратимо.')) return;
    await clearAllData();
    showToast('База очищена');
    await loadAll();
  });
}

async function loadDemoData() {
  const today = todayISO();
  const demoDogs = [
    {
      id: uid('dog'),
      name: 'Арчи',
      breed: 'Померанский шпиц',
      weight: '3.2',
      age: '3 года',
      gender: 'Мальчик',
      birthDate: birthDateMonthsAgo(36),
      photo: null,
      ownerName: 'Анна',
      ownerPhone: '+7 916 555-12-34',
      ownerMessenger: '@anna_spitz',
      behaviorTags: ['Боится фена', 'Любит лакомства'],
      behaviorNotes: 'Нервничает при сушке мордочки, лучше начинать с минимальной скорости фена и давать вкусняшку.',
      groomingPrefs: 'Не стричь слишком коротко! Подравнять контуры ножницами, лапки «кошачьи».',
      visitIntervalWeeks: 4,
      nextVisitDate: addWeeksISO(today, -1),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: uid('dog'),
      name: 'Луна',
      breed: 'Мальтипу',
      weight: '4.8',
      age: '1.5 года',
      gender: 'Девочка',
      birthDate: birthDateMonthsAgo(18),
      photo: null,
      ownerName: 'Дмитрий',
      ownerPhone: '+7 903 777-88-99',
      ownerMessenger: '@dmitry_m',
      behaviorTags: ['Спокойный', 'Любит лакомства'],
      behaviorNotes: 'Идеально стоит на столе, но быстро образуются колтуны за ушами и в подмышках.',
      groomingPrefs: 'Корпус 9мм, мордочка «мишка», бальзам с шёлком.',
      visitIntervalWeeks: 6,
      nextVisitDate: addWeeksISO(today, 0),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: uid('dog'),
      name: 'Тайсон',
      breed: 'Джек-рассел-терьер',
      weight: '7.5',
      age: '5 лет',
      gender: 'Мальчик',
      birthDate: birthDateMonthsAgo(60),
      photo: null,
      ownerName: 'Марина',
      ownerPhone: '+7 926 111-22-33',
      ownerMessenger: '',
      behaviorTags: ['Кусается', 'Боится когтереза', 'Нужен намордник'],
      behaviorNotes: 'При стрижке когтей обязательно надевать мягкий намордник. На передних лапах старая травма пальца — аккуратно!',
      groomingPrefs: 'Экспресс-линька + гигиена + когти.',
      visitIntervalWeeks: 8,
      nextVisitDate: addWeeksISO(today, 3),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];

  for (const d of demoDogs) {
    await saveDog(d);
    await saveVisit({
      id: uid('vis'),
      dogId: d.id,
      date: addWeeksISO(today, -4),
      price: d.name === 'Тайсон' ? 2200 : 3000,
      procedures: d.name === 'Тайсон' ? ['Вычес / Экспресс-линька', 'Когти'] : ['Комплекс'],
      notes: 'Прошлый визит прошёл по плану.',
      createdAt: new Date().toISOString()
    });
  }
  showToast('Загружены 3 демо-питомца');
  await loadAll();
}

// Event Wiring
function setupEvents() {
  // Bottom Nav
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      state.activeTab = tab;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
      updateHeader();
    });
  });

  // Search (Dogs & Visits)
  $('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    $('clearSearchBtn').classList.toggle('hidden', !state.searchQuery);
    renderDogsList();
  });

  $('clearSearchBtn').addEventListener('click', () => {
    state.searchQuery = '';
    $('searchInput').value = '';
    $('clearSearchBtn').classList.add('hidden');
    renderDogsList();
  });

  $('visitsSearchInput').addEventListener('input', (e) => {
    state.visitsSearchQuery = e.target.value;
    $('clearVisitsSearchBtn').classList.toggle('hidden', !state.visitsSearchQuery);
    renderRemindersTab();
  });

  $('clearVisitsSearchBtn').addEventListener('click', () => {
    state.visitsSearchQuery = '';
    $('visitsSearchInput').value = '';
    $('clearVisitsSearchBtn').classList.add('hidden');
    renderRemindersTab();
  });

  // Filters
  $('filterBar').querySelectorAll('.filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeFilter = chip.dataset.filter;
      $('filterBar').querySelectorAll('.filter-chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderDogsList();
    });
  });

  // Add buttons
  $('headerAddBtn').addEventListener('click', () => openDogForm(null));
  $('emptyAddBtn').addEventListener('click', () => openDogForm(null));
  $('emptyDemoBtn').addEventListener('click', loadDemoData);

  // Закрытие модалок по клику на затемнённый фон (оверлей)
  const bindOverlayClose = (modalId) => {
    const modal = $(modalId);
    modal.addEventListener('click', (e) => {
      if (e.target !== modal) return;
      uiCloseLayer(modalId);
    });
  };
  bindOverlayClose('dossierModal');
  bindOverlayClose('dogFormModal');
  bindOverlayClose('visitFormModal');

  // Enter в форме сохраняет карточку/визит, а не перезагружает страницу
  $('dogForm').addEventListener('submit', (e) => {
    e.preventDefault();
    handleSaveDog();
  });
  $('visitForm').addEventListener('submit', (e) => {
    e.preventDefault();
    handleSaveVisit();
  });

  // Dossier Modal
  $('dossierCloseBtn').addEventListener('click', () => {
    uiCloseLayer('dossierModal');
  });

  $('dossierEditBtn').addEventListener('click', () => {
    const dog = state.dogs.find((d) => d.id === state.currentDossierDogId);
    if (dog) openDogForm(dog);
  });

  // Dog Form Modal
  $('dogFormCloseBtn').addEventListener('click', () => $('dogFormModal').classList.add('hidden'));
  $('dogFormSaveBtn').addEventListener('click', handleSaveDog);

  $('dogPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImage(file);
      updatePhotoPreview(compressed);
    } catch {
      showToast('Не удалось обработать фото');
    } finally {
      e.target.value = '';
    }
  });

  $('removePhotoBtn').addEventListener('click', () => updatePhotoPreview(null));

  $('addCustomTagBtn').addEventListener('click', async () => {
    const val = $('customTagInput').value.trim();
    if (!val) return;
    if (!state.customTags.includes(val) && !DEFAULT_BEHAVIOR_TAGS.some((t) => t.label === val)) {
      state.customTags.push(val);
      await setSetting('customBehaviorTags', state.customTags);
    }
    if (!state.selectedTags.includes(val)) {
      state.selectedTags.push(val);
    }
    $('customTagInput').value = '';
    renderBehaviorPicker();
  });

  $('addCustomProcBtn').addEventListener('click', async () => {
    const val = $('visitCustomProcInput').value.trim();
    if (!val) return;
    if (!state.customProcedures.includes(val) && !DEFAULT_PROCEDURES.includes(val)) {
      state.customProcedures.push(val);
      await setSetting('customProcedures', state.customProcedures);
    }
    if (!state.selectedProcedures.includes(val)) {
      state.selectedProcedures.push(val);
    }
    $('visitCustomProcInput').value = '';
    renderProceduresPicker();
  });

  $('visitIntervalInput').addEventListener('change', () => {
    const weeks = Number($('visitIntervalInput').value);
    if (weeks > 0 && !$('nextVisitDateInput').value) {
      $('nextVisitDateInput').value = addWeeksISO(todayISO(), weeks);
    }
  });

  $('deleteDogBtn').addEventListener('click', async () => {
    const id = $('dogIdInput').value;
    if (!id) return;
    if (!confirm('Удалить карточку этого питомца и всю его историю визитов?')) return;
    await deleteDogAndVisits(id);
    uiCloseLayer('dogFormModal');
    uiCloseLayer('dossierModal');
    showToast('Карточка удалена');
    await loadAll();
  });

  // Visit Form Modal
  $('visitFormCloseBtn').addEventListener('click', () => $('visitFormModal').classList.add('hidden'));
  $('visitFormSaveBtn').addEventListener('click', handleSaveVisit);

  $('visitPhotosInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const maxPhotos = MAX_VISIT_PHOTOS;
    const remaining = maxPhotos - state.draftVisitPhotos.length;
    if (remaining <= 0) {
      showToast(`Максимум ${maxPhotos} фото на визит`);
      e.target.value = '';
      return;
    }
    const toProcess = files.slice(0, remaining);
    try {
      for (const file of toProcess) {
        const compressed = await compressImage(file);
        state.draftVisitPhotos.push(compressed);
      }
      renderVisitPhotosGrid();
      if (files.length > remaining) {
        showToast(`Добавлено ${remaining} фото (лимит ${maxPhotos})`);
      }
    } catch {
      showToast('Не удалось обработать фото');
    } finally {
      e.target.value = '';
    }
  });
}

// Lightbox Gallery (Swipe & Zoom)
const lightboxState = {
  photos: [],
  index: 0,
  scale: 1,
  tx: 0,
  ty: 0,
  startDist: 0,
  startScale: 1,
  startX: 0,
  startY: 0,
  lastTx: 0,
  lastTy: 0,
  swipeStartX: 0,
  swipeDx: 0,
  isSwiping: false,
  pinchSeen: false,
  lastTapTime: 0
};

// Держим изображение в рамках вьюпорта: панорамирование ограничено краями фото,
// при scale <= 1 сдвиги гарантированно сбрасываются в центр (без «чёрного» фона).
function clampLightboxPan() {
  const img = $('lightboxImg');
  const stage = $('lightboxStage');
  if (!img || !stage) return;
  if (lightboxState.scale <= 1) {
    lightboxState.tx = 0;
    lightboxState.ty = 0;
    return;
  }
  const maxTx = Math.max(0, (img.offsetWidth * lightboxState.scale - stage.clientWidth) / 2);
  const maxTy = Math.max(0, (img.offsetHeight * lightboxState.scale - stage.clientHeight) / 2);
  lightboxState.tx = Math.min(maxTx, Math.max(-maxTx, lightboxState.tx));
  lightboxState.ty = Math.min(maxTy, Math.max(-maxTy, lightboxState.ty));
}

function applyLightboxTransform(instant = false) {
  const img = $('lightboxImg');
  img.classList.toggle('no-transition', instant);
  clampLightboxPan();
  const { scale, tx, ty } = lightboxState;
  const swipeOffset = scale === 1 && lightboxState.isSwiping ? lightboxState.swipeDx : 0;
  img.style.transform = `translate3d(${tx + swipeOffset}px, ${ty}px, 0) scale(${scale})`;
  $('lightboxZoomResetBtn').textContent = `${Math.round(scale * 100)}%`;
}

function resetLightboxZoom() {
  lightboxState.scale = 1;
  lightboxState.tx = 0;
  lightboxState.ty = 0;
  lightboxState.swipeDx = 0;
  lightboxState.isSwiping = false;
  applyLightboxTransform(false);
}

function setLightboxZoom(nextScale) {
  lightboxState.scale = Math.min(4, Math.max(1, nextScale));
  if (lightboxState.scale <= 1) {
    // Возврат к исходному масштабу — всегда строгий центр
    lightboxState.tx = 0;
    lightboxState.ty = 0;
  }
  applyLightboxTransform(false);
}

function renderLightboxSlide() {
  const { photos, index } = lightboxState;
  if (!photos.length) return;
  $('lightboxImg').src = photos[index];
  $('lightboxCounter').textContent = `${index + 1} / ${photos.length}`;
  const multi = photos.length > 1;
  $('lightboxPrevBtn').classList.toggle('hidden', !multi);
  $('lightboxNextBtn').classList.toggle('hidden', !multi);
  $('lightboxDots').innerHTML = multi
    ? photos
        .map(
          (_, i) =>
            `<button type="button" class="lightbox-dot ${i === index ? 'active' : ''}" data-dot-idx="${i}" aria-label="Фото ${i + 1}"></button>`
        )
        .join('')
    : '';
  $('lightboxDots').querySelectorAll('.lightbox-dot').forEach((dot) => {
    dot.addEventListener('click', () => {
      lightboxState.index = Number(dot.dataset.dotIdx);
      resetLightboxZoom();
      renderLightboxSlide();
    });
  });
}

function stepLightbox(delta) {
  const len = lightboxState.photos.length;
  if (len <= 1) return;
  lightboxState.index = (lightboxState.index + delta + len) % len;
  resetLightboxZoom();
  renderLightboxSlide();
}

function openLightbox(photos, startIndex = 0) {
  lightboxState.photos = Array.isArray(photos) ? photos.filter(Boolean) : [];
  if (!lightboxState.photos.length) return;
  lightboxState.index = Math.max(0, Math.min(startIndex, lightboxState.photos.length - 1));
  resetLightboxZoom();
  renderLightboxSlide();
  openLayer('photoLightbox');
}

function closeLightbox() {
  uiCloseLayer('photoLightbox');
}

function setupLightboxEvents() {
  $('lightboxCloseBtn').addEventListener('click', closeLightbox);
  $('lightboxPrevBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    stepLightbox(-1);
  });
  $('lightboxNextBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    stepLightbox(1);
  });
  $('lightboxZoomInBtn').addEventListener('click', () => setLightboxZoom(lightboxState.scale + 0.5));
  $('lightboxZoomOutBtn').addEventListener('click', () => setLightboxZoom(lightboxState.scale - 0.5));
  $('lightboxZoomResetBtn').addEventListener('click', resetLightboxZoom);

  const stage = $('lightboxStage');

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    setLightboxZoom(lightboxState.scale + delta);
  }, { passive: false });

  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      lightboxState.isSwiping = false;
      lightboxState.swipeDx = 0;
      lightboxState.pinchSeen = true;
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      lightboxState.startDist = Math.hypot(dx, dy);
      lightboxState.startScale = lightboxState.scale;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lightboxState.lastTapTime < 280) {
        // Double-tap to toggle zoom
        setLightboxZoom(lightboxState.scale > 1.1 ? 1 : 2.5);
        lightboxState.lastTapTime = 0;
        return;
      }
      lightboxState.lastTapTime = now;

      if (lightboxState.scale > 1) {
        lightboxState.startX = e.touches[0].clientX;
        lightboxState.startY = e.touches[0].clientY;
        lightboxState.lastTx = lightboxState.tx;
        lightboxState.lastTy = lightboxState.ty;
      } else {
        lightboxState.swipeStartX = e.touches[0].clientX;
        lightboxState.swipeDx = 0;
        lightboxState.isSwiping = true;
      }
    }
  }, { passive: true });

  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && lightboxState.startDist > 0) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      lightboxState.scale = Math.min(4, Math.max(1, lightboxState.startScale * (dist / lightboxState.startDist)));
      if (lightboxState.scale <= 1) {
        lightboxState.tx = 0;
        lightboxState.ty = 0;
      }
      applyLightboxTransform(true);
    } else if (e.touches.length === 1) {
      if (lightboxState.scale > 1) {
        e.preventDefault();
        lightboxState.tx = lightboxState.lastTx + (e.touches[0].clientX - lightboxState.startX);
        lightboxState.ty = lightboxState.lastTy + (e.touches[0].clientY - lightboxState.startY);
        applyLightboxTransform(true);
      } else if (lightboxState.isSwiping) {
        lightboxState.swipeDx = e.touches[0].clientX - lightboxState.swipeStartX;
        applyLightboxTransform(true);
      }
    }
  }, { passive: false });

  stage.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) {
      lightboxState.startDist = 0;
    }
    if (e.touches.length === 0) {
      // Жест завершён: если в нём был pinch — свайп не срабатывает
      if (lightboxState.pinchSeen) {
        lightboxState.pinchSeen = false;
        lightboxState.isSwiping = false;
        lightboxState.swipeDx = 0;
        applyLightboxTransform(false);
        return;
      }
      lightboxState.pinchSeen = false;
    }
    if (lightboxState.isSwiping && e.touches.length === 0) {
      const dx = lightboxState.swipeDx;
      lightboxState.isSwiping = false;
      lightboxState.swipeDx = 0;
      if (Math.abs(dx) > 60 && lightboxState.photos.length > 1) {
        stepLightbox(dx < 0 ? 1 : -1);
      } else {
        applyLightboxTransform(false);
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if ($('photoLightbox').classList.contains('hidden')) return;
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft') stepLightbox(-1);
    else if (e.key === 'ArrowRight') stepLightbox(1);
  });
}

// --- Пошаговая навигация «Назад»: открытые слои (модалки, карточка, галерея) ---
// При открытии слой пушится в history.pushState, системная кнопка «Назад»
// закрывает верхний слой (popstate), а ручное закрытие «съедает» одно состояние.
const layerStack = []; // 'dossierModal' | 'dogFormModal' | 'visitFormModal' | 'photoLightbox'
let pushedStates = 0; // сколько состояний мы добавили через pushState
let ignorePopstate = 0; // сколько popstate ожидается после собственного history.back()

function closeLayerOnly(id) {
  $(id).classList.add('hidden');
  if (id === 'dossierModal') state.currentDossierDogId = null;
  if (id === 'photoLightbox') resetLightboxZoom();
}

function openLayer(id) {
  layerStack.push(id);
  $(id).classList.remove('hidden');
  try {
    history.pushState({ groomLayer: true }, '');
    pushedStates++;
  } catch (err) {}
}

function uiCloseLayer(id) {
  const idx = layerStack.lastIndexOf(id);
  if (idx !== -1) layerStack.splice(idx, 1);
  closeLayerOnly(id);
  if (pushedStates > 0) {
    pushedStates--;
    ignorePopstate++;
    try {
      history.back();
    } catch (err) {
      ignorePopstate = 0;
    }
  }
}

window.addEventListener('popstate', () => {
  if (ignorePopstate > 0) {
    ignorePopstate--;
    return;
  }
  if (pushedStates > 0) pushedStates = Math.max(0, pushedStates - 1);
  const top = layerStack.pop();
  if (top) closeLayerOnly(top);
});

// Register Service Worker with automatic update & IndexedDB preservation
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {});
  });
}

setupLightboxEvents();
setupEvents();
loadAll();
